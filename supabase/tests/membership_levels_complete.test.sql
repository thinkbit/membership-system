-- Checks for MEM-03-2 (membership levels complete): seat limit, archive instead of delete,
-- level order and field rules in the DB.
--
-- Run on a LOCAL throwaway Postgres 16 only (see README "SQL tests"), after the migrations and seed:
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/00_local_supabase_stub.sql \
--        -f supabase/migrations/20261207000000_init_membership_schema.sql \
--        -f supabase/migrations/20261207010000_data_foundation.sql \
--        -f supabase/migrations/20261207020000_foundation_fixes.sql \
--        -f supabase/migrations/20261209000000_membership_levels_complete.sql \
--        -f supabase/seed.sql \
--        -f supabase/tests/membership_levels_complete.test.sql
-- Runs in one transaction and rolls back.
--
-- Seed actors: org1 (sample-alumni) a..01: owner b..01, treasurer b..02, member b..05
--              org2 (sample-cycling) a..02: owner b..03, admin b..04, member b..06
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned

begin;

create schema tests;
grant usage on schema tests to anon, authenticated;

-- Expects `stmt` to fail with SQLSTATE `code`; when `msg` is given the message must contain it.
create function tests.expect_error(stmt text, code text, label text, msg text default null) returns text
language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    if sqlstate = code and (msg is null or position(msg in sqlerrm) > 0) then
      return 'PASS: ' || label || ' (' || sqlstate || ': ' || sqlerrm || ')';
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

create function tests.expect_rows(stmt text, expected bigint, label text) returns text
language plpgsql as $$
declare
  n bigint;
begin
  execute stmt;
  get diagnostics n = row_count;
  if n is distinct from expected then
    raise exception 'FAIL: % -> % rows changed, expected %', label, n, expected;
  end if;
  return 'PASS: ' || label || ' (' || n || ' rows)';
end;
$$;

grant execute on all functions in schema tests to anon, authenticated;

\echo '== 1. A level with a maximum of 2 members refuses a third approval'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
set role authenticated;
select tests.expect_rows($$insert into membership.membership_levels (id, org_id, name, dues_centavos, period, approval, max_members)
  values ('c0000000-0000-4000-8000-0000000000e1', 'a0000000-0000-4000-8000-000000000001', 'Board Seat', 0, 'year', 'review', 2)$$,
  1, 'owner creates a level with max 2 members');
select tests.expect_rows($$insert into membership.members (id, org_id, email, full_name, level_id, status) values
  ('d0000000-0000-4000-8000-0000000000e1', 'a0000000-0000-4000-8000-000000000001', 'seat.one@example.com', 'Seat One', 'c0000000-0000-4000-8000-0000000000e1', 'applied'),
  ('d0000000-0000-4000-8000-0000000000e2', 'a0000000-0000-4000-8000-000000000001', 'seat.two@example.com', 'Seat Two', 'c0000000-0000-4000-8000-0000000000e1', 'applied'),
  ('d0000000-0000-4000-8000-0000000000e3', 'a0000000-0000-4000-8000-000000000001', 'seat.three@example.com', 'Seat Three', 'c0000000-0000-4000-8000-0000000000e1', 'applied')$$,
  3, 'three applicants wait for review (applied does not take a seat)');
select tests.expect_count($$select 1 from membership.change_member_status('d0000000-0000-4000-8000-0000000000e1', 'pending_payment', 'approved')$$,
  1, 'first approval');
select tests.expect_count($$select 1 from membership.change_member_status('d0000000-0000-4000-8000-0000000000e2', 'pending_payment', 'approved')$$,
  1, 'second approval');
select tests.expect_error($$select membership.change_member_status('d0000000-0000-4000-8000-0000000000e3', 'pending_payment', 'approved')$$,
  'ML001', 'third approval refused, message names the limit', 'allows at most 2 members');
select tests.expect_error($$insert into membership.members (org_id, email, full_name, level_id, status)
  values ('a0000000-0000-4000-8000-000000000001', 'seat.four@example.com', 'Seat Four', 'c0000000-0000-4000-8000-0000000000e1', 'pending_payment')$$,
  'ML001', 'adding an approved member to a full level is refused');
select tests.expect_error($$update membership.members set level_id = 'c0000000-0000-4000-8000-0000000000e1'
  where org_id = 'a0000000-0000-4000-8000-000000000001' and status = 'active'
    and level_id = 'c0000000-0000-4000-8000-000000000011' and member_no is not null
    and id = (select id from membership.members where org_id = 'a0000000-0000-4000-8000-000000000001'
              and status = 'active' and level_id = 'c0000000-0000-4000-8000-000000000011' order by id limit 1)$$,
  'ML001', 'moving an active member onto a full level is refused');
reset role;

-- The treasurer counts every member too (the check runs with definer rights).
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
set role authenticated;
select tests.expect_error($$select membership.change_member_status('d0000000-0000-4000-8000-0000000000e3', 'pending_payment', 'approved')$$,
  'ML001', 'treasurer approval is refused as well', 'at most 2 members');
reset role;

select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
set role authenticated;
select tests.expect_rows($$update membership.members set member_no = 'TEST-00001' where id = 'd0000000-0000-4000-8000-0000000000e1'$$,
  1, 'officer numbers the approved member');
select tests.expect_count($$select 1 from membership.change_member_status('d0000000-0000-4000-8000-0000000000e1', 'active', 'paid')$$,
  1, 'an approved member moving to active keeps the same seat');
select tests.expect_rows($$update membership.membership_levels set max_members = 3 where id = 'c0000000-0000-4000-8000-0000000000e1'$$,
  1, 'owner raises the maximum to 3');
select tests.expect_count($$select 1 from membership.change_member_status('d0000000-0000-4000-8000-0000000000e3', 'pending_payment', 'approved')$$,
  1, 'third approval succeeds after the maximum is raised');
reset role;

\echo '== 2. Archiving a level'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
set role authenticated;
create temp table associate_before as
  select count(*) as n from membership.members where level_id = 'c0000000-0000-4000-8000-000000000013';
select tests.expect_rows($$update membership.membership_levels set active = false where id = 'c0000000-0000-4000-8000-000000000013'$$,
  1, 'owner archives Associate');
select tests.expect_count($$select count(*) from membership.members where level_id = 'c0000000-0000-4000-8000-000000000013'$$,
  (select n from associate_before), 'existing members keep the archived level');
select tests.expect_error($$insert into membership.members (org_id, email, full_name, level_id, status)
  values ('a0000000-0000-4000-8000-000000000001', 'late.joiner@example.com', 'Late Joiner', 'c0000000-0000-4000-8000-000000000013', 'applied')$$,
  'ML002', 'a new member cannot be put on an archived level', 'archived');
select tests.expect_error($$update membership.members set level_id = 'c0000000-0000-4000-8000-000000000013'
  where id = 'd0000000-0000-4000-8000-0000000000e2'$$,
  'ML002', 'a member cannot be moved onto an archived level');
select tests.expect_rows($$delete from membership.membership_levels where id = 'c0000000-0000-4000-8000-000000000013'$$,
  0, 'owner cannot delete the archived level');
select tests.expect_rows($$update membership.membership_levels set active = true where id = 'c0000000-0000-4000-8000-000000000013'$$,
  1, 'owner restores Associate');
select tests.expect_rows($$update membership.membership_levels set active = false where id = 'c0000000-0000-4000-8000-000000000013'$$,
  1, 'owner archives Associate again');
reset role;

-- A member already on the archived level can still change status (e.g. renew).
select tests.expect_count($$select count(*) from (
  select membership.change_member_status(m.id, 'active', 'renewed')
  from membership.members m
  where m.level_id = 'c0000000-0000-4000-8000-000000000013' and m.status = 'grace'
  limit 1) x$$,
  (select least(count(*), 1) from membership.members m
   where m.level_id = 'c0000000-0000-4000-8000-000000000013' and m.status = 'grace'),
  'a member on the archived level can still renew');

set role anon;
select tests.expect_count($$select count(*) from membership.membership_levels where id = 'c0000000-0000-4000-8000-000000000013'$$,
  0, 'the join page cannot see the archived level');
select tests.expect_error($$insert into membership.applications (org_id, applicant_email, applicant_name, level_id)
  values ('a0000000-0000-4000-8000-000000000001', 'applicant@example.com', 'Applicant Example', 'c0000000-0000-4000-8000-000000000013')$$,
  '42501', 'nobody can apply for an archived level');
reset role;

\echo '== 3. Level order'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
set role authenticated;
select tests.expect_count($$select 1 from membership.set_level_order('a0000000-0000-4000-8000-000000000001',
  (select array_agg(id order by sort_order desc, name desc) from membership.membership_levels where org_id = 'a0000000-0000-4000-8000-000000000001'))$$,
  1, 'owner reverses the level order');
select tests.expect_count($$select count(*) from membership.membership_levels
  where id = 'c0000000-0000-4000-8000-000000000014' and sort_order = 1$$, 1, 'Lifetime (was last of the seed levels) is now first');
select tests.expect_count($$select count(*) from membership.membership_levels
  where id = 'c0000000-0000-4000-8000-000000000011' and sort_order = 4$$, 1, 'Regular (was first) is now fourth');
select tests.expect_error($$select membership.set_level_order('a0000000-0000-4000-8000-000000000001',
  array['c0000000-0000-4000-8000-000000000011']::uuid[])$$, '22023', 'a partial list is refused');
select tests.expect_error($$select membership.set_level_order('a0000000-0000-4000-8000-000000000001',
  (select array_agg(id) from membership.membership_levels where org_id = 'a0000000-0000-4000-8000-000000000001' and id <> 'c0000000-0000-4000-8000-000000000011')
  || 'c0000000-0000-4000-8000-000000000021'::uuid)$$, '22023', 'a level of another org is refused');
select tests.expect_error($$select membership.set_level_order('a0000000-0000-4000-8000-000000000002',
  (select array_agg(id) from membership.membership_levels where org_id = 'a0000000-0000-4000-8000-000000000002'))$$,
  '42501', 'org A owner cannot reorder org B');
reset role;

select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
set role authenticated;
select tests.expect_error($$select membership.set_level_order('a0000000-0000-4000-8000-000000000001',
  (select array_agg(id) from membership.membership_levels where org_id = 'a0000000-0000-4000-8000-000000000001'))$$,
  '42501', 'treasurer cannot reorder levels');
reset role;

set role anon;
select tests.expect_error($$select membership.set_level_order('a0000000-0000-4000-8000-000000000001', array[]::uuid[])$$,
  '42501', 'anon cannot call set_level_order');
select tests.expect_count($$select count(*) from (
  select name from membership.membership_levels where org_id = 'a0000000-0000-4000-8000-000000000001'
  order by sort_order, name limit 1) x where name = 'Lifetime'$$, 1, 'the join page lists levels in the new order');
reset role;

\echo '== 4. Field rules in the DB'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
set role authenticated;
select tests.expect_error($$insert into membership.membership_levels (org_id, name)
  values ('a0000000-0000-4000-8000-000000000001', 'regular')$$, '23505', 'duplicate name, different case, same org');
select tests.expect_error($$insert into membership.membership_levels (org_id, name)
  values ('a0000000-0000-4000-8000-000000000001', 'Associate')$$, '23505', 'name of an archived level is still taken');
select tests.expect_error($$insert into membership.membership_levels (org_id, name)
  values ('a0000000-0000-4000-8000-000000000001', '   ')$$, '23514', 'empty name');
select tests.expect_error($$insert into membership.membership_levels (org_id, name)
  values ('a0000000-0000-4000-8000-000000000001', repeat('x', 101))$$, '23514', 'name over 100 characters');
select tests.expect_error($$insert into membership.membership_levels (org_id, name, max_members)
  values ('a0000000-0000-4000-8000-000000000001', 'Zero Seats', 0)$$, '23514', 'maximum of 0');
reset role;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000004', false) \g /dev/null
set role authenticated;
select tests.expect_rows($$insert into membership.membership_levels (org_id, name)
  values ('a0000000-0000-4000-8000-000000000002', 'Regular')$$, 1, 'the same name is fine in another org');
reset role;

\echo '== ALL CHECKS PASSED'
rollback;
