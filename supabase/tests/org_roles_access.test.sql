-- Checks for MEM-02-3 (sign-in & roles, test stage): RLS and triggers on membership.org_roles.
--   1. A user sees only their own org_roles rows, plus every row of an org they are an officer of.
--   2. An admin cannot grant, change or remove the owner role; treasurers and members cannot write
--      roles at all; nobody writes another org's roles; platform admins are read-only.
--   3. An organization can never lose its last owner (delete or demote).
--   4. claim_my_memberships() cannot be bypassed: a member cannot link a row to themselves directly.
-- claim_my_memberships() matching rules are in account_claim.test.sql (MEM-02-2).
--
-- Run on a LOCAL throwaway Postgres 16 only: bash supabase/tests/run.sh org_roles_access
-- Runs in one transaction and rolls back.
--
-- Seed: org1 (sample-alumni) a..01: owner b..01, treasurer b..02.
--       org2 (sample-cycling) a..02: owner b..03, admin b..04.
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

create function tests.act_as(uid text) returns void
language sql as $$
  select set_config('request.jwt.claim.sub', uid, false);
$$;
grant execute on function tests.act_as(text) to anon, authenticated;

-- Extra fake users (all @example.com):
--   e1: treasurer of org2 only      e2: no role anywhere      e3: platform admin (user_roles)
--   e4: admin of org2 who is also an admin of org1 (to try moving rows between orgs)
insert into auth.users (id, email, email_confirmed_at) values
  ('e0000000-0000-4000-8000-0000000000e1', 'roles.treasurer@example.com', now()),
  ('e0000000-0000-4000-8000-0000000000e2', 'roles.nobody@example.com',    now()),
  ('e0000000-0000-4000-8000-0000000000e3', 'roles.platform@example.com',  now()),
  ('e0000000-0000-4000-8000-0000000000e4', 'roles.twoorgs@example.com',   now());

insert into membership.org_roles (org_id, profile_id, role) values
  ('a0000000-0000-4000-8000-000000000002', 'e0000000-0000-4000-8000-0000000000e1', 'treasurer'),
  ('a0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-0000000000e4', 'admin'),
  ('a0000000-0000-4000-8000-000000000002', 'e0000000-0000-4000-8000-0000000000e4', 'admin');

insert into membership.user_roles (user_id, role)
values ('e0000000-0000-4000-8000-0000000000e3', 'admin');

-- =============================================================================================
\echo '== 1. Who sees which org_roles rows'
-- =============================================================================================
select tests.act_as('e0000000-0000-4000-8000-0000000000e2') \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from membership.org_roles$$, 0, 'a user with no role sees no org_roles rows');
reset role;

select tests.act_as('b0000000-0000-4000-8000-000000000005') \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from membership.org_roles$$, 0, 'a plain member sees no officer rows of their org');
reset role;

select tests.act_as('e0000000-0000-4000-8000-0000000000e1') \g /dev/null
set role authenticated;
select tests.expect_count(
  $$select count(*) from membership.org_roles where org_id = 'a0000000-0000-4000-8000-000000000002'$$,
  4, 'a treasurer of org2 sees every org2 officer row');
select tests.expect_count(
  $$select count(*) from membership.org_roles where org_id = 'a0000000-0000-4000-8000-000000000001'$$,
  0, 'the org2 treasurer sees no org1 rows');
reset role;

select tests.act_as('b0000000-0000-4000-8000-000000000002') \g /dev/null
set role authenticated;
select tests.expect_count(
  $$select count(*) from membership.org_roles where org_id = 'a0000000-0000-4000-8000-000000000001'$$,
  3, 'the org1 treasurer sees every org1 officer row');
select tests.expect_count(
  $$select count(*) from membership.org_roles where org_id <> 'a0000000-0000-4000-8000-000000000001'$$,
  0, 'the org1 treasurer sees no other org''s rows');
reset role;

select tests.act_as('e0000000-0000-4000-8000-0000000000e3') \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from membership.org_roles$$, 7, 'a platform admin reads every org''s rows');
reset role;

select tests.act_as('') \g /dev/null
set role anon;
select tests.expect_error($$select count(*) from membership.org_roles$$, '42501', 'anon cannot read org_roles');
reset role;

-- =============================================================================================
\echo '== 2. An admin cannot grant, change or remove the owner role'
-- =============================================================================================
select tests.act_as('b0000000-0000-4000-8000-000000000004') \g /dev/null -- admin of org2
set role authenticated;
select tests.expect_error(
  $$insert into membership.org_roles (org_id, profile_id, role)
    values ('a0000000-0000-4000-8000-000000000002', 'e0000000-0000-4000-8000-0000000000e2', 'owner')$$,
  '42501', 'admin cannot grant the owner role to someone else');
select tests.expect_error(
  $$update membership.org_roles set role = 'owner'
    where org_id = 'a0000000-0000-4000-8000-000000000002' and profile_id = 'b0000000-0000-4000-8000-000000000004'$$,
  '42501', 'admin cannot promote themselves to owner');
select tests.expect_error(
  $$update membership.org_roles set role = 'owner'
    where org_id = 'a0000000-0000-4000-8000-000000000002' and profile_id = 'e0000000-0000-4000-8000-0000000000e1'$$,
  '42501', 'admin cannot promote a treasurer to owner');
select tests.expect_count(
  $$with u as (update membership.org_roles set role = 'admin'
     where org_id = 'a0000000-0000-4000-8000-000000000002' and profile_id = 'b0000000-0000-4000-8000-000000000003'
     returning 1) select count(*) from u$$,
  0, 'admin cannot demote the owner (no row changed)');
select tests.expect_count(
  $$with u as (update membership.org_roles set profile_id = 'b0000000-0000-4000-8000-000000000004'
     where org_id = 'a0000000-0000-4000-8000-000000000002' and role = 'owner'
     returning 1) select count(*) from u$$,
  0, 'admin cannot hand the owner row to someone else');
select tests.expect_count(
  $$with d as (delete from membership.org_roles
     where org_id = 'a0000000-0000-4000-8000-000000000002' and role = 'owner'
     returning 1) select count(*) from d$$,
  0, 'admin cannot remove the owner (no row deleted)');
-- Positive control: admins do manage non-owner roles.
select tests.expect_count(
  $$with i as (insert into membership.org_roles (org_id, profile_id, role)
     values ('a0000000-0000-4000-8000-000000000002', 'e0000000-0000-4000-8000-0000000000e2', 'treasurer')
     returning 1) select count(*) from i$$,
  1, 'admin can add a treasurer');
select tests.expect_count(
  $$with d as (delete from membership.org_roles
     where org_id = 'a0000000-0000-4000-8000-000000000002' and profile_id = 'e0000000-0000-4000-8000-0000000000e2'
     returning 1) select count(*) from d$$,
  1, 'admin can remove a treasurer');
-- Another org's roles are out of reach.
select tests.expect_error(
  $$insert into membership.org_roles (org_id, profile_id, role)
    values ('a0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-0000000000e2', 'admin')$$,
  '42501', 'org2 admin cannot add officers to org1');
select tests.expect_count(
  $$with d as (delete from membership.org_roles where org_id = 'a0000000-0000-4000-8000-000000000001' returning 1)
    select count(*) from d$$,
  0, 'org2 admin cannot remove org1 officers');
reset role;

select tests.act_as('e0000000-0000-4000-8000-0000000000e4') \g /dev/null -- admin of org1 and org2
set role authenticated;
select tests.expect_count(
  $$with u as (update membership.org_roles set org_id = 'a0000000-0000-4000-8000-000000000002'
     where org_id = 'a0000000-0000-4000-8000-000000000001' and role = 'owner' returning 1) select count(*) from u$$,
  0, 'an admin of two orgs cannot move the org1 owner row into org2');
reset role;

\echo '== 2b. Treasurers, members and platform admins cannot write roles'
select tests.act_as('e0000000-0000-4000-8000-0000000000e1') \g /dev/null -- treasurer of org2
set role authenticated;
select tests.expect_error(
  $$insert into membership.org_roles (org_id, profile_id, role)
    values ('a0000000-0000-4000-8000-000000000002', 'e0000000-0000-4000-8000-0000000000e2', 'treasurer')$$,
  '42501', 'treasurer cannot add officers');
select tests.expect_count(
  $$with u as (update membership.org_roles set role = 'admin'
     where profile_id = 'e0000000-0000-4000-8000-0000000000e1' returning 1) select count(*) from u$$,
  0, 'treasurer cannot promote themselves');
reset role;

select tests.act_as('b0000000-0000-4000-8000-000000000005') \g /dev/null -- plain member
set role authenticated;
select tests.expect_error(
  $$insert into membership.org_roles (org_id, profile_id, role)
    values ('a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000005', 'owner')$$,
  '42501', 'a member cannot make themselves owner');
reset role;

select tests.act_as('e0000000-0000-4000-8000-0000000000e3') \g /dev/null -- platform admin
set role authenticated;
select tests.expect_error(
  $$insert into membership.org_roles (org_id, profile_id, role)
    values ('a0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-0000000000e3', 'owner')$$,
  '42501', 'a platform admin cannot add officers (read-only)');
select tests.expect_count(
  $$with d as (delete from membership.org_roles returning 1) select count(*) from d$$,
  0, 'a platform admin cannot remove officers');
reset role;

-- =============================================================================================
\echo '== 3. An organization never loses its last owner'
-- =============================================================================================
select tests.act_as('b0000000-0000-4000-8000-000000000001') \g /dev/null -- only owner of org1
set role authenticated;
select tests.expect_error(
  $$delete from membership.org_roles
    where org_id = 'a0000000-0000-4000-8000-000000000001' and profile_id = 'b0000000-0000-4000-8000-000000000001'$$,
  '23514', 'the last owner cannot remove themselves');
select tests.expect_error(
  $$update membership.org_roles set role = 'admin'
    where org_id = 'a0000000-0000-4000-8000-000000000001' and profile_id = 'b0000000-0000-4000-8000-000000000001'$$,
  '23514', 'the last owner cannot demote themselves');
-- With a second owner, one of them may step down; the other then becomes the last owner.
select tests.expect_count(
  $$with u as (update membership.org_roles set role = 'owner'
     where org_id = 'a0000000-0000-4000-8000-000000000001' and profile_id = 'b0000000-0000-4000-8000-000000000002'
     returning 1) select count(*) from u$$,
  1, 'an owner can make the treasurer a second owner');
select tests.expect_count(
  $$with u as (update membership.org_roles set role = 'admin'
     where org_id = 'a0000000-0000-4000-8000-000000000001' and profile_id = 'b0000000-0000-4000-8000-000000000001'
     returning 1) select count(*) from u$$,
  1, 'with two owners, one can step down to admin');
reset role;

select tests.act_as('b0000000-0000-4000-8000-000000000002') \g /dev/null -- now the only owner of org1
set role authenticated;
select tests.expect_error(
  $$delete from membership.org_roles where org_id = 'a0000000-0000-4000-8000-000000000001' and role = 'owner'$$,
  '23514', 'the new last owner cannot be removed either');
reset role;

-- Deleting the whole organization still works (cascade removes its owner rows).
select tests.act_as('b0000000-0000-4000-8000-000000000003') \g /dev/null -- owner of org2
set role authenticated;
select tests.expect_count(
  $$with d as (delete from membership.organizations where id = 'a0000000-0000-4000-8000-000000000002' returning 1)
    select count(*) from d$$,
  1, 'an owner can still delete the whole organization');
reset role;
select tests.expect_count(
  $$select count(*) from membership.org_roles where org_id = 'a0000000-0000-4000-8000-000000000002'$$,
  0, 'its roles went with it');

-- =============================================================================================
\echo '== 4. Account claim only through claim_my_memberships()'
-- =============================================================================================
insert into membership.members (id, org_id, email, full_name, level_id, status)
select 'd0000000-0000-4000-8000-0000000000f1', 'a0000000-0000-4000-8000-000000000001', 'someone.else@example.com',
       'Someone Else', id, 'applied'
from membership.membership_levels
where org_id = 'a0000000-0000-4000-8000-000000000001'
order by sort_order
limit 1;

select tests.act_as('e0000000-0000-4000-8000-0000000000e2') \g /dev/null
set role authenticated;
select tests.expect_count(
  $$with u as (update membership.members set profile_id = 'e0000000-0000-4000-8000-0000000000e2'
     where id = 'd0000000-0000-4000-8000-0000000000f1' returning 1) select count(*) from u$$,
  0, 'a user cannot link an unclaimed member row to themselves directly');
select tests.expect_count($$select membership.claim_my_memberships()$$, 0, 'claim ignores rows with another email');
reset role;
select tests.expect_count(
  $$select count(*) from membership.members where id = 'd0000000-0000-4000-8000-0000000000f1' and profile_id is null$$,
  1, 'the row stays unclaimed');

rollback;
