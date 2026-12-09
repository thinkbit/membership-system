-- Checks for MEM-B01: one user can create at most 5 organizations through create_organization().
--
-- Run on a LOCAL throwaway Postgres 16 only (see README "SQL tests"), after the migrations and seed:
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/00_local_supabase_stub.sql \
--        -f supabase/migrations/20261207000000_init_membership_schema.sql \
--        -f supabase/migrations/20261207010000_data_foundation.sql \
--        -f supabase/migrations/20261207020000_foundation_fixes.sql \
--        -f supabase/migrations/20261209010000_limit_orgs_per_user.sql \
--        -f supabase/seed.sql \
--        -f supabase/tests/org_creation_limit.test.sql
-- Runs in one transaction and rolls back.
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

insert into auth.users (id, email, raw_user_meta_data) values
  ('b0000000-0000-4000-8000-0000000000c1', 'busy.founder@example.com', '{"full_name": "Bea Founder"}'),
  ('b0000000-0000-4000-8000-0000000000c2', 'other.founder@example.com', '{"full_name": "Odi Founder"}');

\echo '== 1. A user can create up to 5 organizations'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-0000000000c1', false) \g /dev/null
set role authenticated;
select membership.create_organization('cap-club-1', 'Cap Club 1') \g /dev/null
select membership.create_organization('cap-club-2', 'Cap Club 2') \g /dev/null
select membership.create_organization('cap-club-3', 'Cap Club 3') \g /dev/null
select membership.create_organization('cap-club-4', 'Cap Club 4') \g /dev/null
select membership.create_organization('cap-club-5', 'Cap Club 5') \g /dev/null
select tests.expect_count($$select count(*) from membership.org_roles
  where profile_id = 'b0000000-0000-4000-8000-0000000000c1' and role = 'owner'$$, 5, 'five orgs created');

\echo '== 2. The 6th is rejected with a clear error and creates nothing'
select tests.expect_error($$select membership.create_organization('cap-club-6', 'Cap Club 6')$$, '54000', 'sixth org rejected');
do $$
begin
  perform membership.create_organization('cap-club-7', 'Cap Club 7');
exception when others then
  if sqlerrm not like 'organization limit reached%' then
    raise exception 'FAIL: unexpected message: %', sqlerrm;
  end if;
end;
$$;
select 'PASS: error message says the organization limit was reached';
select tests.expect_count($$select count(*) from membership.organizations where slug in ('cap-club-6', 'cap-club-7')$$,
  0, 'no org row created past the cap');

-- Handing ownership away does not free a slot: the cap counts orgs the user created.
insert into membership.org_roles (org_id, profile_id, role)
select id, 'b0000000-0000-4000-8000-0000000000c2', 'owner' from membership.organizations where slug = 'cap-club-1';
delete from membership.org_roles
where profile_id = 'b0000000-0000-4000-8000-0000000000c1'
  and org_id = (select id from membership.organizations where slug = 'cap-club-1');
select tests.expect_error($$select membership.create_organization('cap-club-8', 'Cap Club 8')$$, '54000', 'giving away ownership does not free a slot');

-- An owner cannot clear created_by on their org to free a slot.
select tests.expect_error($$update membership.organizations set created_by = null where slug = 'cap-club-2'$$, '42501', 'owner cannot clear created_by');
reset role;

\echo '== 3. The cap is per user'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-0000000000c2', false) \g /dev/null
set role authenticated;
select membership.create_organization('other-club', 'Other Club') \g /dev/null
select tests.expect_count($$select count(*) from membership.organizations where slug = 'other-club'$$, 1, 'another user can still create');
reset role;

\echo '== 4. Owner rows given by someone else do not count toward the cap'
-- The other founder (c2) has created 1 org (section 3) and co-owns cap-club-1 (section 2). An
-- existing owner makes them co-owner of a seed org too. After 3 more creates they own 6 orgs but
-- created only 4, so a 5th create must still succeed: the cap counts orgs the user created, not
-- owner rows.
insert into membership.org_roles (org_id, profile_id, role)
values ('a0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-0000000000c2', 'owner');
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-0000000000c2', false) \g /dev/null
set role authenticated;
select membership.create_organization('other-club-2', 'Other Club 2') \g /dev/null
select membership.create_organization('other-club-3', 'Other Club 3') \g /dev/null
select membership.create_organization('other-club-4', 'Other Club 4') \g /dev/null
select tests.expect_count($$select count(*) from membership.org_roles
  where profile_id = 'b0000000-0000-4000-8000-0000000000c2' and role = 'owner'$$, 6, 'co-owner owns 6 orgs, created 4');
select membership.create_organization('other-club-5', 'Other Club 5') \g /dev/null
select tests.expect_count($$select count(*) from membership.organizations where slug = 'other-club-5'$$, 1, 'co-owned seed org not counted: 5th create allowed');
select tests.expect_error($$select membership.create_organization('other-club-6', 'Other Club 6')$$, '54000', '6th created org still rejected');
reset role;

\echo '== ALL CHECKS PASSED'
rollback;
