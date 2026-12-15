-- Checks for MEM-01-3 (organizations & onboarding, test stage): who can read and change an
-- organization row, and the fixes in 20261215154152_org_onboarding_security.sql.
--   1. Org A owner cannot read or update Org B; an Org A member cannot update Org A settings.
--   2. A treasurer cannot update the organization or add officers.
--   3. A platform admin reads every org but updates none.
--   4. A signed-out visitor reads only the public_organizations fields.
--   5. settings.plan cannot be changed by an owner; bad colour / grace days / year change nothing.
--   6. Fixes: reserved URL names, URL name cannot be changed, logo_path stays in the org's folder.
-- Creation, slug format and read isolation: org_onboarding.test.sql. Invites: org_invites.test.sql.
--
-- Run on a LOCAL throwaway Postgres 16 only: bash supabase/tests/run.sh org_onboarding_security
-- Runs in one transaction and rolls back.
--
-- Seed: org A (sample-alumni) a..01: owner b..01, treasurer b..02, claimed member b..05.
--       org B (sample-cycling) a..02: owner b..03, admin b..04.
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

create function tests.act_as(uid text) returns void
language sql as $$
  select set_config('request.jwt.claim.sub', uid, false);
$$;

grant execute on all functions in schema tests to anon, authenticated;

-- Snapshot of both org rows, to prove that denied writes changed nothing.
create table tests.before as
select id, slug, name, logo_path, primary_color, settings from membership.organizations;
grant select on tests.before to anon, authenticated;

create function tests.unchanged(org uuid) returns bigint
language sql security definer set search_path = '' as $$
  select count(*) from membership.organizations o join tests.before b using (id)
  where o.id = org and o.slug = b.slug and o.name = b.name
    and o.logo_path is not distinct from b.logo_path
    and o.primary_color is not distinct from b.primary_color and o.settings = b.settings;
$$;
grant execute on function tests.unchanged(uuid) to anon, authenticated;

-- A platform admin (user_roles) with no org role.
insert into auth.users (id, email, email_confirmed_at)
values ('e0000000-0000-4000-8000-0000000001f1', 'onboarding.platform@example.com', now());
insert into membership.user_roles (user_id, role) values ('e0000000-0000-4000-8000-0000000001f1', 'admin');

-- The claimed member of org A really is a member (and not an officer).
select tests.expect_count($$select count(*) from membership.members
  where org_id = 'a0000000-0000-4000-8000-000000000001' and profile_id = 'b0000000-0000-4000-8000-000000000005'$$,
  1, 'seed: b..05 is a claimed member of org A');

-- =============================================================================================
\echo '== 1. Org A owner cannot read or update Org B; Org A member cannot update Org A settings'
-- =============================================================================================
select tests.act_as('b0000000-0000-4000-8000-000000000001') \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from membership.organizations where id = 'a0000000-0000-4000-8000-000000000002'$$,
  0, 'org A owner cannot read org B');
select tests.expect_count($$with u as (update membership.organizations set name = 'Taken Over', primary_color = '#000000',
    settings = settings || '{"grace_days": 0}'::jsonb
  where id = 'a0000000-0000-4000-8000-000000000002' returning 1) select count(*) from u$$,
  0, 'org A owner updates no org B row');
select tests.expect_count($$with d as (delete from membership.organizations
  where id = 'a0000000-0000-4000-8000-000000000002' returning 1) select count(*) from d$$,
  0, 'org A owner deletes no org B row');
reset role;
select tests.expect_count($$select tests.unchanged('a0000000-0000-4000-8000-000000000002')$$, 1, 'org B row unchanged');

select tests.act_as('b0000000-0000-4000-8000-000000000005') \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from membership.organizations where id = 'a0000000-0000-4000-8000-000000000001'$$,
  1, 'org A member reads org A');
select tests.expect_count($$with u as (update membership.organizations
  set settings = settings || '{"membership_year": "anniversary", "grace_days": 365}'::jsonb
  where id = 'a0000000-0000-4000-8000-000000000001' returning 1) select count(*) from u$$,
  0, 'org A member cannot update org A settings');
select tests.expect_count($$with u as (update membership.organizations set name = 'Member Renamed'
  where id = 'a0000000-0000-4000-8000-000000000001' returning 1) select count(*) from u$$,
  0, 'org A member cannot rename org A');
select tests.expect_error($$insert into membership.org_roles (org_id, profile_id, role)
  values ('a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000005', 'admin')$$,
  '42501', 'org A member cannot make themselves an officer');
select tests.expect_error($$select membership.invite_officer('a0000000-0000-4000-8000-000000000001', 'member.invite@example.com', 'admin')$$,
  '42501', 'org A member cannot invite officers');
reset role;
select tests.expect_count($$select tests.unchanged('a0000000-0000-4000-8000-000000000001')$$, 1, 'org A row unchanged after member attempts');

-- =============================================================================================
\echo '== 2. A treasurer cannot update the organization or add officers'
-- =============================================================================================
select tests.act_as('b0000000-0000-4000-8000-000000000002') \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from membership.organizations where id = 'a0000000-0000-4000-8000-000000000001'$$,
  1, 'treasurer reads own org');
select tests.expect_count($$with u as (update membership.organizations set name = 'Treasurer Renamed', primary_color = '#000000'
  where id = 'a0000000-0000-4000-8000-000000000001' returning 1) select count(*) from u$$,
  0, 'treasurer cannot change name or branding');
select tests.expect_count($$with u as (update membership.organizations set settings = settings || '{"grace_days": 1}'::jsonb
  where id = 'a0000000-0000-4000-8000-000000000001' returning 1) select count(*) from u$$,
  0, 'treasurer cannot change settings');
select tests.expect_error($$insert into membership.org_roles (org_id, profile_id, role)
  values ('a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000005', 'treasurer')$$,
  '42501', 'treasurer cannot add an officer directly');
select tests.expect_count($$with u as (update membership.org_roles set role = 'admin'
  where org_id = 'a0000000-0000-4000-8000-000000000001' and profile_id = 'b0000000-0000-4000-8000-000000000002'
  returning 1) select count(*) from u$$,
  0, 'treasurer cannot promote themselves');
select tests.expect_error($$select membership.invite_officer('a0000000-0000-4000-8000-000000000001', 'treasurer.invite@example.com', 'treasurer')$$,
  '42501', 'treasurer cannot invite an officer');
reset role;
select tests.expect_count($$select tests.unchanged('a0000000-0000-4000-8000-000000000001')$$, 1, 'org A row unchanged after treasurer attempts');
select tests.expect_count($$select count(*) from membership.org_roles where org_id = 'a0000000-0000-4000-8000-000000000001'$$,
  2, 'org A still has exactly its two seeded officers');
select tests.expect_count($$select count(*) from membership.org_invites$$, 0, 'no invitation was stored');

-- =============================================================================================
\echo '== 3. A platform admin reads every org but updates none'
-- =============================================================================================
select tests.act_as('e0000000-0000-4000-8000-0000000001f1') \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from membership.organizations
  where id in ('a0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002')$$,
  2, 'platform admin reads both orgs');
select tests.expect_count($$with u as (update membership.organizations set name = 'Platform Renamed', primary_color = '#000000'
  returning 1) select count(*) from u$$,
  0, 'platform admin updates no org');
select tests.expect_count($$with u as (update membership.organizations set settings = settings || '{"plan": "pro"}'::jsonb
  returning 1) select count(*) from u$$,
  0, 'platform admin cannot change any org''s settings through RLS');
select tests.expect_count($$with d as (delete from membership.organizations returning 1) select count(*) from d$$,
  0, 'platform admin deletes no org');
select tests.expect_error($$insert into membership.org_roles (org_id, profile_id, role)
  values ('a0000000-0000-4000-8000-000000000002', 'e0000000-0000-4000-8000-0000000001f1', 'owner')$$,
  '42501', 'platform admin cannot add an officer');
reset role;
select tests.expect_count($$select tests.unchanged('a0000000-0000-4000-8000-000000000001') + tests.unchanged('a0000000-0000-4000-8000-000000000002')$$,
  2, 'both org rows unchanged after platform admin attempts');

-- =============================================================================================
\echo '== 4. A signed-out visitor reads only the public_organizations fields'
-- =============================================================================================
select tests.act_as('') \g /dev/null
set role anon;
select tests.expect_error($$select count(*) from membership.organizations$$, '42501', 'anon cannot read the organizations table');
select tests.expect_error($$update membership.organizations set name = 'Anon' where true$$, '42501', 'anon cannot update organizations');
select tests.expect_error($$select settings from membership.public_organizations$$, '42703', 'the public view has no settings column (plan, grace days)');
select tests.expect_error($$select created_by from membership.public_organizations$$, '42703', 'the public view has no created_by column');
select tests.expect_count($$select count(*) from membership.public_organizations where slug = 'sample-alumni' and name = 'Sample Alumni Association'$$,
  1, 'anon reads the public name by slug');
select tests.expect_error($$select count(*) from membership.org_roles$$, '42501', 'anon cannot read officers');
select tests.expect_error($$select count(*) from membership.profiles$$, '42501', 'anon cannot read profiles');
reset role;
select tests.expect_count($$select count(*) from information_schema.columns
  where table_schema = 'membership' and table_name = 'public_organizations'
    and column_name not in ('id', 'slug', 'name', 'logo_path', 'primary_color', 'directory_enabled', 'membership_year')$$,
  0, 'public_organizations exposes only id, slug, name, logo, colour, directory flag and membership year');

-- =============================================================================================
\echo '== 5. Owner writes: plan is locked, bad values change nothing'
-- =============================================================================================
select tests.act_as('b0000000-0000-4000-8000-000000000001') \g /dev/null
set role authenticated;
select tests.expect_error($$update membership.organizations set settings = settings || '{"plan": "enterprise"}'::jsonb
  where id = 'a0000000-0000-4000-8000-000000000001'$$, '42501', 'owner cannot change settings.plan');
select tests.expect_error($$update membership.organizations set settings = settings || '{"grace_days": -1}'::jsonb
  where id = 'a0000000-0000-4000-8000-000000000001'$$, '23514', 'negative grace days rejected');
select tests.expect_error($$update membership.organizations set settings = settings || '{"grace_days": 366}'::jsonb
  where id = 'a0000000-0000-4000-8000-000000000001'$$, '23514', 'grace days over 365 rejected');
select tests.expect_error($$update membership.organizations set settings = settings || '{"grace_days": 1.5}'::jsonb
  where id = 'a0000000-0000-4000-8000-000000000001'$$, '23514', 'fractional grace days rejected');
select tests.expect_error($$update membership.organizations set settings = settings || '{"grace_days": "30"}'::jsonb
  where id = 'a0000000-0000-4000-8000-000000000001'$$, '23514', 'grace days as text rejected');
select tests.expect_error($$update membership.organizations set settings = settings || '{"membership_year": "fiscal"}'::jsonb
  where id = 'a0000000-0000-4000-8000-000000000001'$$, '23514', 'unknown membership year rejected');
select tests.expect_error($$update membership.organizations set name = '   '
  where id = 'a0000000-0000-4000-8000-000000000001'$$, '23514', 'blank name rejected');
select tests.expect_count($$with u as (update membership.organizations
  set settings = settings || '{"membership_year": "anniversary", "grace_days": 0}'::jsonb
  where id = 'a0000000-0000-4000-8000-000000000001' returning 1) select count(*) from u$$,
  1, 'owner can set anniversary year and 0 grace days');
select tests.expect_count($$select count(*) from membership.organizations
  where id = 'a0000000-0000-4000-8000-000000000001' and settings ->> 'plan' = 'free'$$,
  1, 'plan still free after the owner''s settings update');
reset role;

-- =============================================================================================
\echo '== 6. Fixes: reserved URL names, URL name cannot be changed, logo stays in the org folder'
-- =============================================================================================
insert into auth.users (id, email, email_confirmed_at)
values ('e0000000-0000-4000-8000-0000000001f2', 'onboarding.founder@example.com', now());
select tests.act_as('e0000000-0000-4000-8000-0000000001f2') \g /dev/null
set role authenticated;
select tests.expect_error($$select membership.create_organization('new', 'Shadows The Wizard')$$, '23514', 'reserved slug "new" rejected');
select tests.expect_error($$select membership.create_organization('admin', 'Looks Official')$$, '23514', 'reserved slug "admin" rejected');
select tests.expect_error($$select membership.create_organization('login', 'Phishy')$$, '23514', 'reserved slug "login" rejected');
select tests.expect_count($$select count(*) from membership.organizations where created_by = 'e0000000-0000-4000-8000-0000000001f2'$$,
  0, 'rejected reserved slugs create no org');
select tests.expect_count($$select count(*) from membership.org_roles where profile_id = 'e0000000-0000-4000-8000-0000000001f2'$$,
  0, 'rejected reserved slugs create no owner row');
select membership.create_organization('onboarding-fixes', 'Onboarding Fixes Club') \g /dev/null
select tests.expect_count($$select count(*) from membership.organizations where slug = 'onboarding-fixes'$$, 1, 'a normal slug still works');
reset role;

select tests.act_as('b0000000-0000-4000-8000-000000000001') \g /dev/null
set role authenticated;
select tests.expect_error($$update membership.organizations set slug = 'renamed-alumni'
  where id = 'a0000000-0000-4000-8000-000000000001'$$, '42501', 'owner cannot change the URL name');
select tests.expect_count($$with u as (update membership.organizations set slug = slug, name = 'Sample Alumni Association'
  where id = 'a0000000-0000-4000-8000-000000000001' returning 1) select count(*) from u$$,
  1, 'an update that keeps the URL name still works');
select tests.expect_error($$update membership.organizations set logo_path = 'a0000000-0000-4000-8000-000000000002/logo.png'
  where id = 'a0000000-0000-4000-8000-000000000001'$$, '23514', 'logo_path in another org''s folder rejected');
select tests.expect_error($$update membership.organizations set logo_path = 'logo.png'
  where id = 'a0000000-0000-4000-8000-000000000001'$$, '23514', 'logo_path outside any org folder rejected');
select tests.expect_error($$update membership.organizations set logo_path = 'a0000000-0000-4000-8000-000000000001/x/../logo.png'
  where id = 'a0000000-0000-4000-8000-000000000001'$$, '23514', 'nested logo_path rejected');
select tests.expect_count($$with u as (update membership.organizations
  set logo_path = 'a0000000-0000-4000-8000-000000000001/1b4e28ba-2fa1-4d2a-8c3d-0b1e2f3a4b5c.png'
  where id = 'a0000000-0000-4000-8000-000000000001' returning 1) select count(*) from u$$,
  1, 'logo_path in the org''s own folder accepted');
select tests.expect_count($$with u as (update membership.organizations set logo_path = null
  where id = 'a0000000-0000-4000-8000-000000000001' returning 1) select count(*) from u$$,
  1, 'logo can be removed');
reset role;

\echo '== ALL CHECKS PASSED'
rollback;
