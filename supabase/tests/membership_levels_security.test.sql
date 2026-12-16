-- Checks for MEM-03-3 (membership levels: Test): who reaches which membership_levels rows.
--   * a signed-out visitor sees only active levels and writes nothing
--   * an Org A admin cannot read archived levels of, or create, edit, reorder or delete any level
--     of, Org B, and cannot move a level into Org B
--   * an officer of both orgs still cannot move a level between them (migration 20261209074015)
--   * a treasurer and a member cannot insert, update or delete levels
--   * a platform admin can read every level but write none
-- Run with: bash supabase/tests/run.sh membership_levels_security (local throwaway Postgres only).
-- Runs in one transaction and rolls back.
--
-- Here Org A = sample-alumni (a..01) and Org B = sample-cycling (a..02).
-- Seed actors: Org A owner b..01, treasurer b..02, member b..05; Org B owner b..03, admin b..04.
-- Added below: Org A admin b..07, officer of both orgs b..08, platform admin b..09.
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

-- Runs a data-changing statement and returns how many rows it touched (RLS hides denied rows).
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

-- Every way a caller could try to change levels of one org. Each must change 0 rows (update,
-- delete) or fail with 42501 (insert, reorder).
create function tests.expect_no_level_writes(org uuid, who text) returns setof text
language plpgsql as $$
declare
  ids uuid[];
begin
  return next tests.expect_error(format($s$insert into membership.membership_levels (org_id, name, dues_centavos)
    values (%L, 'Sneaky Level', 0)$s$, org), '42501', who || ' cannot insert a level');
  return next tests.expect_rows(format($s$update membership.membership_levels set dues_centavos = 1 where org_id = %L$s$, org),
    0, who || ' cannot change dues');
  return next tests.expect_rows(format($s$update membership.membership_levels set name = name || ' X' where org_id = %L$s$, org),
    0, who || ' cannot rename');
  return next tests.expect_rows(format($s$update membership.membership_levels set active = not active where org_id = %L$s$, org),
    0, who || ' cannot archive or restore');
  return next tests.expect_rows(format($s$update membership.membership_levels set sort_order = 99 where org_id = %L$s$, org),
    0, who || ' cannot change sort_order directly');
  return next tests.expect_rows(format($s$update membership.membership_levels set max_members = 1, approval = 'review', period = 'month'
    where org_id = %L$s$, org), 0, who || ' cannot change limit, approval or period');
  return next tests.expect_rows(format($s$delete from membership.membership_levels where org_id = %L$s$, org),
    0, who || ' cannot delete');
  -- The real ids, so only the role check can refuse the reorder.
  select array_agg(id order by sort_order desc) into ids from membership.membership_levels l where l.org_id = org;
  return next tests.expect_error(format($s$select membership.set_level_order(%L, %L)$s$, org, ids),
    '42501', who || ' cannot reorder');
end;
$$;

grant execute on all functions in schema tests to anon, authenticated;

-- Fixture (as the superuser): one archived level per org, extra actors.
update membership.membership_levels set active = false
  where id in ('c0000000-0000-4000-8000-000000000014', 'c0000000-0000-4000-8000-000000000023');

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change)
select '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email, '', now(),
  '{}'::jsonb, '{}'::jsonb, now(), now(), '', '', '', ''
from (values
  ('b0000000-0000-4000-8000-000000000007'::uuid, 'alumni.admin@example.com'),
  ('b0000000-0000-4000-8000-000000000008'::uuid, 'two.clubs@example.com'),
  ('b0000000-0000-4000-8000-000000000009'::uuid, 'platform.support@example.com')
) as u (id, email);

insert into membership.org_roles (org_id, profile_id, role) values
  ('a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000007', 'admin'),
  ('a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000008', 'owner'),
  ('a0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000008', 'admin');
insert into membership.user_roles (user_id, role) values ('b0000000-0000-4000-8000-000000000009', 'admin');

-- Snapshot to prove the denied writes below changed nothing.
create temp table levels_before as select * from membership.membership_levels;

\echo '== 1. Signed-out visitor: active levels only, no writes'
select set_config('request.jwt.claim.sub', '', false) \g /dev/null
set role anon;
select tests.expect_count($$select count(*) from membership.membership_levels$$, 6, 'anon sees the 6 active levels of both orgs');
select tests.expect_count($$select count(*) from membership.membership_levels where not active$$, 0, 'anon sees no archived level');
select tests.expect_count($$select count(*) from membership.membership_levels
  where id in ('c0000000-0000-4000-8000-000000000014', 'c0000000-0000-4000-8000-000000000023')$$,
  0, 'anon cannot open an archived level by id');
select tests.expect_error($$insert into membership.membership_levels (org_id, name)
  values ('a0000000-0000-4000-8000-000000000001', 'Anon Level')$$, '42501', 'anon cannot insert a level');
-- anon has no UPDATE or DELETE grant at all.
select tests.expect_error($$update membership.membership_levels set dues_centavos = 0$$, '42501', 'anon cannot update levels');
select tests.expect_error($$delete from membership.membership_levels$$, '42501', 'anon cannot delete levels');
select tests.expect_error($$select membership.set_level_order('a0000000-0000-4000-8000-000000000001', array[]::uuid[])$$,
  '42501', 'anon cannot call set_level_order');
reset role;

\echo '== 2. Org A admin cannot touch any Org B level'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000007', false) \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from membership.membership_levels where org_id = 'a0000000-0000-4000-8000-000000000002'$$,
  3, 'Org A admin sees only the active (public) Org B levels');
select tests.expect_no_level_writes('a0000000-0000-4000-8000-000000000002', 'Org A admin in Org B');
select tests.expect_rows($$update membership.membership_levels set org_id = 'a0000000-0000-4000-8000-000000000001'
  where org_id = 'a0000000-0000-4000-8000-000000000002'$$, 0, 'Org A admin cannot pull an Org B level into Org A');
select tests.expect_error($$update membership.membership_levels set org_id = 'a0000000-0000-4000-8000-000000000002'
  where id = 'c0000000-0000-4000-8000-000000000012'$$, '42501', 'Org A admin cannot push an Org A level into Org B');
select tests.expect_rows($$update membership.membership_levels set dues_centavos = 120000
  where id = 'c0000000-0000-4000-8000-000000000012'$$, 1, 'Org A admin still edits Org A levels');
reset role;

\echo '== 3. Officer of both orgs cannot move a level between them'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000008', false) \g /dev/null
set role authenticated;
insert into membership.membership_levels (id, org_id, name)
  values ('c0000000-0000-4000-8000-0000000000e1', 'a0000000-0000-4000-8000-000000000001', 'Unused Level');
select tests.expect_error($$update membership.membership_levels set org_id = 'a0000000-0000-4000-8000-000000000002'
  where id = 'c0000000-0000-4000-8000-0000000000e1'$$, '42501', 'unused level cannot move to the other org');
select tests.expect_error($$update membership.membership_levels set org_id = 'a0000000-0000-4000-8000-000000000001'
  where id = 'c0000000-0000-4000-8000-000000000021'$$, '42501', 'level with members cannot move either');
select tests.expect_error($$update membership.membership_levels set id = gen_random_uuid()
  where id = 'c0000000-0000-4000-8000-0000000000e1'$$, '42501', 'level id cannot be changed');
select tests.expect_rows($$update membership.membership_levels set org_id = org_id, name = 'Unused Level 2'
  where id = 'c0000000-0000-4000-8000-0000000000e1'$$, 1, 'an update that keeps org_id still works');
reset role;
select tests.expect_count($$select count(*) from membership.membership_levels
  where id = 'c0000000-0000-4000-8000-0000000000e1' and org_id = 'a0000000-0000-4000-8000-000000000001'$$,
  1, 'the level is still in its own org');
delete from membership.membership_levels where id = 'c0000000-0000-4000-8000-0000000000e1';

\echo '== 4. Treasurer cannot write levels'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from membership.membership_levels where org_id = 'a0000000-0000-4000-8000-000000000001'$$,
  4, 'treasurer reads every Org A level, archived included');
select tests.expect_no_level_writes('a0000000-0000-4000-8000-000000000001', 'treasurer');
reset role;

\echo '== 5. Member cannot write levels'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000005', false) \g /dev/null
set role authenticated;
select tests.expect_no_level_writes('a0000000-0000-4000-8000-000000000001', 'member');
reset role;

\echo '== 6. Platform admin reads everything, writes nothing'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000009', false) \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from membership.membership_levels$$, 8, 'platform admin reads all 8 levels');
select tests.expect_count($$select count(*) from membership.membership_levels where not active$$,
  2, 'platform admin reads archived levels too');
select tests.expect_no_level_writes('a0000000-0000-4000-8000-000000000001', 'platform admin in Org A');
select tests.expect_no_level_writes('a0000000-0000-4000-8000-000000000002', 'platform admin in Org B');
reset role;

\echo '== 7. Nothing denied above changed a row'
select tests.expect_count($$select count(*) from (
    (select id, org_id, name, dues_centavos, period, approval, max_members, active, sort_order from levels_before
     where id <> 'c0000000-0000-4000-8000-000000000012')
    except
    (select id, org_id, name, dues_centavos, period, approval, max_members, active, sort_order from membership.membership_levels)
  ) changed$$, 0, 'every level other than the one Org A admin edited is unchanged');

\echo '== ALL CHECKS PASSED'
rollback;
