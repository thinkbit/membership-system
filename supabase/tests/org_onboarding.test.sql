-- Checks for MEM-01-1 (organizations & onboarding): create_organization, slug rules, org isolation.
--
-- Run on a LOCAL throwaway Postgres 16 only (see README "SQL tests"), after the migrations and seed:
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/00_local_supabase_stub.sql \
--        -f supabase/migrations/20261207000000_init_membership_schema.sql \
--        -f supabase/migrations/20261207010000_data_foundation.sql \
--        -f supabase/migrations/20261207020000_foundation_fixes.sql \
--        -f supabase/seed.sql \
--        -f supabase/tests/org_onboarding.test.sql
-- Runs in one transaction and rolls back.
--
-- Seed actors: org1 (sample-alumni) a..01: owner b..01; org2 (sample-cycling) a..02: owner b..03
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned

begin;

create schema tests;
grant usage on schema tests to anon, authenticated;

create function tests.expect_error(stmt text, code text, label text) returns text
language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    if sqlstate = code then
      return 'PASS: ' || label || ' (' || sqlstate || ')';
    end if;
    raise exception 'FAIL: % -> unexpected error % %', label, sqlstate, sqlerrm;
  end;
  raise exception 'FAIL: % -> statement succeeded, expected %', label, code;
end;
$$;

create function tests.expect_count(stmt text, expected bigint, label text) returns text
language plpgsql as $$
declare
  n bigint;
begin
  execute stmt into n;
  if n is distinct from expected then
    raise exception 'FAIL: % -> got %, expected %', label, n, expected;
  end if;
  return 'PASS: ' || label || ' (' || n || ')';
end;
$$;

grant execute on all functions in schema tests to anon, authenticated;

-- A brand-new user with no org yet.
insert into auth.users (id, email, raw_user_meta_data)
values ('b0000000-0000-4000-8000-0000000000a1', 'new.founder@example.com', '{"full_name": "Nia Founder"}');

\echo '== 1. Creating an org makes the creator its owner'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-0000000000a1', false) \g /dev/null
set role authenticated;
select membership.create_organization('founders-club', 'Founders Club') \g /dev/null
select tests.expect_count($$select count(*) from membership.org_roles r
  join membership.organizations o on o.id = r.org_id
  where o.slug = 'founders-club' and r.role = 'owner' and r.profile_id = 'b0000000-0000-4000-8000-0000000000a1'$$,
  1, 'creator is owner in org_roles');
select tests.expect_count($$select count(*) from membership.organizations where slug = 'founders-club'$$, 1, 'creator can read the new org');

\echo '== 2. Rejected slugs create nothing'
select tests.expect_error($$select membership.create_organization('founders-club', 'Duplicate')$$, '23505', 'taken slug rejected');
select tests.expect_error($$select membership.create_organization('ab', 'Too Short')$$, '23514', 'slug under 3 chars rejected');
select tests.expect_error($$select membership.create_organization('My Club', 'Spaces')$$, '23514', 'slug with spaces rejected');
select tests.expect_error($$select membership.create_organization('MyClub', 'Capitals')$$, '23514', 'slug with capitals rejected');
select tests.expect_count($$select count(*) from membership.organizations where name in ('Duplicate', 'Too Short', 'Spaces', 'Capitals')$$,
  0, 'no org row created by rejected calls');
select tests.expect_count($$select count(*) from membership.org_roles where profile_id = 'b0000000-0000-4000-8000-0000000000a1'$$,
  1, 'no extra owner rows created by rejected calls');

\echo '== 3. Org isolation'
-- The new founder is not part of the seed orgs: they see nothing of them.
select tests.expect_count($$select count(*) from membership.organizations where slug in ('sample-alumni', 'sample-cycling')$$, 0, 'founder cannot read other orgs');
select tests.expect_count($$select count(*) from membership.members where org_id in ('a0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002')$$, 0, 'founder reads no members of other orgs');
select tests.expect_count($$select count(*) from membership.invoices where org_id <> (select id from membership.organizations where slug = 'founders-club')$$, 0, 'founder reads no invoices of other orgs');
reset role;

-- Org A (alumni) owner cannot see Org B (cycling) rows.
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from membership.organizations where slug = 'sample-cycling'$$, 0, 'org A owner cannot read org B');
select tests.expect_count($$select count(*) from membership.members where org_id = 'a0000000-0000-4000-8000-000000000002'$$, 0, 'org A owner reads no org B members');
select tests.expect_count($$select count(*) from membership.org_roles where org_id = 'a0000000-0000-4000-8000-000000000002'$$, 0, 'org A owner reads no org B roles');
select tests.expect_count($$select count(*) from membership.invoices where org_id = 'a0000000-0000-4000-8000-000000000002'$$, 0, 'org A owner reads no org B invoices');
select tests.expect_count($$select count(*) from membership.organizations where slug = 'sample-alumni'$$, 1, 'org A owner reads own org');
reset role;

\echo '== 4. A user in two orgs sees both (org switcher source)'
insert into membership.org_roles (org_id, profile_id, role)
values ('a0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001', 'admin');
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from membership.organizations where slug in ('sample-alumni', 'sample-cycling')$$, 2, 'two-org user reads both orgs');
select tests.expect_count($$select count(*) from membership.org_roles where profile_id = 'b0000000-0000-4000-8000-000000000001'$$, 2, 'two-org user sees both own roles');
reset role;

\echo '== 5. Anonymous users cannot create orgs'
set role anon;
select tests.expect_error($$select membership.create_organization('anon-club', 'Anon Club')$$, '42501', 'anon cannot call create_organization');
reset role;

\echo '== ALL CHECKS PASSED'
rollback;
