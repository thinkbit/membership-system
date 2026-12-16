-- Checks for MEM-05-3 (member records: test): row-level security on membership.members and
-- membership.member_status_history, seen from every kind of user.
--   1. An org A officer (owner, treasurer) cannot read, change or filter into org B's members or
--      their status history; a crafted filter on org B's ids finds nothing.
--   2. A member reads only their own member row and their own status history.
--   3. A treasurer can change a member's status and dates (directly and through
--      update_member_membership) but not their name, email, level or batch.
--   4. Nobody (owner, admin, treasurer, member, platform admin, anon) can insert, update or delete
--      member_status_history rows; history is written only by the members_record_status trigger.
--   5. anon reads no member and no history.
--
-- Run by supabase/tests/run.sh on a LOCAL throwaway Postgres 16 (README "SQL tests").
-- Runs in one transaction and rolls back.
--
-- Seed actors: org1 (sample-alumni) a..01: owner b..01, treasurer b..02, member b..05 (SAA-00001)
--              org2 (sample-cycling) a..02: owner b..03, admin b..04, member b..06 (SCC-00001)
-- Seed levels: org1 c..11 (Regular), org2 c..21.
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

create function tests.expect_true(stmt text, label text) returns text
language plpgsql as $$
declare
  ok boolean;
begin
  execute stmt into ok;
  if ok is not true then
    raise exception 'FAIL: %', label;
  end if;
  return 'PASS: ' || label;
end;
$$;

grant execute on all functions in schema tests to anon, authenticated;

-- A platform admin (read-only support) for section 4.
insert into auth.users (id, email, email_confirmed_at) values
  ('e0000000-0000-4000-8000-0000000005f1', 'mem05.platform@example.com', now());
insert into membership.user_roles (user_id, role) values ('e0000000-0000-4000-8000-0000000005f1', 'admin');

-- Ids used below (read as the superuser before switching roles).
select id as own_member from membership.members
where org_id = 'a0000000-0000-4000-8000-000000000001' and profile_id = 'b0000000-0000-4000-8000-000000000005' \gset
select id as org1_other from membership.members
where org_id = 'a0000000-0000-4000-8000-000000000001' and status = 'active' and profile_id is null
order by member_no limit 1 \gset
select id as org2_member from membership.members
where org_id = 'a0000000-0000-4000-8000-000000000002' order by member_no limit 1 \gset
select count(*) as org1_total from membership.members where org_id = 'a0000000-0000-4000-8000-000000000001' \gset
select count(*) as own_history from membership.member_status_history where member_id = :'own_member' \gset
select id as other_level from membership.membership_levels
where org_id = 'a0000000-0000-4000-8000-000000000001'
  and id <> (select level_id from membership.members where id = :'org1_other')
order by name limit 1 \gset

select tests.expect_true(format($$select %s > 0 and %L::uuid is not null and %L::uuid is not null and %L::uuid is not null$$,
  :'own_history', :'org1_other', :'org2_member', :'other_level'), 'setup: seed has the members and history these checks need');

-- =============================================================================================
\echo '== 1. Org A officers cannot reach org B members or their history'
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null

select tests.expect_true(format($$select count(*) = %s from membership.members$$, :'org1_total'),
  'org A owner sees exactly the org A members and nothing else');
select tests.expect_true($$select count(*) = 0 from membership.members where org_id = 'a0000000-0000-4000-8000-000000000002'$$,
  'org A owner reads no org B member');
select tests.expect_true(format($$select count(*) = 0 from membership.members where id = %L$$, :'org2_member'),
  'org A owner cannot read an org B member by id');
select tests.expect_true($$select count(*) = 0 from membership.member_status_history where org_id = 'a0000000-0000-4000-8000-000000000002'$$,
  'org A owner reads no org B status history');
select tests.expect_true($$select count(*) = 0 from membership.members where level_id = 'c0000000-0000-4000-8000-000000000021'$$,
  'a crafted filter on an org B level finds nothing');
select tests.expect_true($$select count(*) = 0 from membership.members
  where org_id = 'a0000000-0000-4000-8000-000000000001' and level_id = 'c0000000-0000-4000-8000-000000000021'$$,
  'org A scope plus an org B level finds nothing');
select tests.expect_true(format($$with u as (update membership.members set full_name = 'Hijacked' where id = %L returning 1)
  select count(*) = 0 from u$$, :'org2_member'), 'org A owner cannot update an org B member (0 rows)');
select tests.expect_true(format($$with d as (delete from membership.members where id = %L returning 1)
  select count(*) = 0 from d$$, :'org2_member'), 'org A owner cannot delete an org B member (0 rows)');
select tests.expect_error(format($$select membership.update_member_membership('a0000000-0000-4000-8000-000000000001',
  %L, 'suspended', 'Crafted', null, null)$$, :'org2_member'), 'P0002', 'org B member id under org A is not found');

select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
select tests.expect_true($$select count(*) = 0 from membership.members where org_id <> 'a0000000-0000-4000-8000-000000000001'$$,
  'org A treasurer reads no other org''s members');
select tests.expect_true($$select count(*) = 0 from membership.member_status_history where org_id <> 'a0000000-0000-4000-8000-000000000001'$$,
  'org A treasurer reads no other org''s status history');
select tests.expect_error(format($$select membership.update_member_membership('a0000000-0000-4000-8000-000000000002',
  %L, 'suspended', 'Crafted', null, null)$$, :'org2_member'), '42501', 'org A treasurer cannot change an org B member''s status');

select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000004', false) \g /dev/null
select tests.expect_true($$select count(*) = 0 from membership.members where org_id = 'a0000000-0000-4000-8000-000000000001'$$,
  'org B admin reads no org A member');

-- =============================================================================================
\echo '== 2. A member reads only their own member row and status history'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000005', false) \g /dev/null

select tests.expect_true(format($$select count(*) = 1 and bool_and(id = %L) from membership.members$$, :'own_member'),
  'member sees exactly one member row: their own');
select tests.expect_true(format($$select count(*) = 0 from membership.members where id = %L$$, :'org1_other'),
  'member cannot read another member of the same org by id');
select tests.expect_true(format($$select count(*) = %s and bool_and(member_id = %L) from membership.member_status_history$$,
  :'own_history', :'own_member'), 'member sees all of their own status history and no one else''s');
select tests.expect_true(format($$select count(*) = 0 from membership.member_status_history where member_id = %L$$, :'org1_other'),
  'member cannot read another member''s history by id');
select tests.expect_error(format($$update membership.members set status = 'suspended' where id = %L$$, :'own_member'),
  '42501', 'member cannot change their own status');
select tests.expect_error(format($$update membership.members set expires_on = '2099-12-31' where id = %L$$, :'own_member'),
  '42501', 'member cannot change their own expiry date');
select tests.expect_error(format($$update membership.members set level_id = 'c0000000-0000-4000-8000-000000000011',
  email = 'mem05.self@example.com' where id = %L$$, :'own_member'), '42501', 'member cannot change their own email or level');
select tests.expect_true(format($$with u as (update membership.members set full_name = 'Renamed' where id = %L returning 1)
  select count(*) = 0 from u$$, :'org1_other'), 'member cannot update another member (0 rows)');
select tests.expect_error(format($$select membership.update_member_membership('a0000000-0000-4000-8000-000000000001',
  %L, 'archived', 'Leaving', null, null)$$, :'own_member'), '42501', 'member cannot call update_member_membership');
select tests.expect_error($$select membership.import_members('a0000000-0000-4000-8000-000000000001', '[]')$$,
  '42501', 'member cannot call import_members');

select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000006', false) \g /dev/null
select tests.expect_true($$select count(*) = 0 from membership.members where org_id = 'a0000000-0000-4000-8000-000000000001'$$,
  'org B member reads no org A member');

-- =============================================================================================
\echo '== 3. Treasurer: status and dates yes; name, email, level and batch no'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null

select tests.expect_true(format($$with u as (update membership.members set expires_on = '2027-06-30' where id = %L returning expires_on)
  select count(*) = 1 and bool_and(expires_on = '2027-06-30') from u$$, :'org1_other'), 'treasurer changes the expiry date directly');
select tests.expect_true(format($$select (membership.update_member_membership('a0000000-0000-4000-8000-000000000001',
  %L, 'suspended', 'MEM-05-3 unpaid dues', '2025-02-01', '2027-06-30')) ->> 'status' = 'suspended'$$, :'org1_other'),
  'treasurer changes status and dates through update_member_membership');
select tests.expect_true(format($$select joined_on = '2025-02-01' from membership.members where id = %L$$, :'org1_other'),
  'treasurer''s joined date is saved');
select tests.expect_error(format($$update membership.members set full_name = 'Renamed' where id = %L$$, :'org1_other'),
  '42501', 'treasurer cannot change the name');
select tests.expect_error(format($$update membership.members set email = 'mem05.treasurer.edit@example.com' where id = %L$$, :'org1_other'),
  '42501', 'treasurer cannot change the email');
select tests.expect_error(format($$update membership.members set level_id = %L where id = %L$$, :'other_level', :'org1_other'),
  '42501', 'treasurer cannot move the member to another level');
select tests.expect_error(format($$update membership.members set batch = '1999' where id = %L$$, :'org1_other'),
  '42501', 'treasurer cannot change the batch');
reset role;
select tests.expect_true(format($$select full_name <> 'Renamed' and status = 'suspended' from membership.members where id = %L$$, :'org1_other'),
  'after the refused edits only the status and dates changed');
select tests.expect_true(format($$select count(*) = 1 from membership.member_status_history
  where member_id = %L and to_status = 'suspended' and reason = 'MEM-05-3 unpaid dues'
  and changed_by = 'b0000000-0000-4000-8000-000000000002'$$, :'org1_other'),
  'the trigger recorded the treasurer''s change with its reason');

-- =============================================================================================
\echo '== 4. Nobody writes member_status_history directly'
select id as history_row from membership.member_status_history where member_id = :'own_member' limit 1 \gset

create function tests.history_write_refused(uid text, member uuid, history uuid) returns setof text
language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', uid, false);
  return next tests.expect_error(format($s$insert into membership.member_status_history (org_id, member_id, from_status, to_status, reason)
    values ('a0000000-0000-4000-8000-000000000001', %L, 'active', 'archived', 'forged')$s$, member),
    '42501', uid || ' cannot insert a status history row');
  return next tests.expect_error(format($s$update membership.member_status_history set reason = 'edited' where id = %L$s$, history),
    '42501', uid || ' cannot edit a status history row');
  return next tests.expect_error(format($s$delete from membership.member_status_history where id = %L$s$, history),
    '42501', uid || ' cannot delete a status history row');
end;
$$;
grant execute on function tests.history_write_refused(text, uuid, uuid) to anon, authenticated;
set role authenticated;

select tests.history_write_refused('b0000000-0000-4000-8000-000000000001', :'own_member', :'history_row');  -- owner
select tests.history_write_refused('b0000000-0000-4000-8000-000000000002', :'own_member', :'history_row');  -- treasurer
select tests.history_write_refused('b0000000-0000-4000-8000-000000000004', :'own_member', :'history_row');  -- other org admin
select tests.history_write_refused('b0000000-0000-4000-8000-000000000005', :'own_member', :'history_row');  -- the member
select tests.history_write_refused('e0000000-0000-4000-8000-0000000005f1', :'own_member', :'history_row');  -- platform admin
reset role;
set role anon;
select tests.history_write_refused('', :'own_member', :'history_row');                                    -- anon
reset role;
select tests.expect_true(format($$select count(*) = %s and bool_and(reason is distinct from 'edited')
  from membership.member_status_history where member_id = %L$$, :'own_history', :'own_member'),
  'the member''s history is unchanged after every refused write');

-- =============================================================================================
\echo '== 5. anon reads no member and no history'
set role anon;
select tests.expect_error($$select count(*) from membership.members$$, '42501', 'anon cannot read members');
select tests.expect_error($$select count(*) from membership.member_status_history$$, '42501', 'anon cannot read status history');
reset role;

rollback;
