-- Checks for MEM-03-1 (membership levels core): who may read and write membership_levels.
--
-- Run on a LOCAL throwaway Postgres 16 only (see README "SQL tests"), after the migrations and seed:
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/00_local_supabase_stub.sql \
--        -f supabase/migrations/20261207000000_init_membership_schema.sql \
--        -f supabase/migrations/20261207010000_data_foundation.sql \
--        -f supabase/migrations/20261207020000_foundation_fixes.sql \
--        -f supabase/seed.sql \
--        -f supabase/tests/membership_levels.test.sql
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

grant execute on all functions in schema tests to anon, authenticated;

\echo '== 1. Owner creates and edits a level (dues 1,500.50 -> 150050 centavos)'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
set role authenticated;
select tests.expect_rows($$insert into membership.membership_levels (id, org_id, name, dues_centavos, period, approval, active)
  values ('c0000000-0000-4000-8000-0000000000f1', 'a0000000-0000-4000-8000-000000000001', 'Test Level', 150050, 'year', 'review', true)$$,
  1, 'owner inserts a level');
select tests.expect_count($$select count(*) from membership.membership_levels
  where id = 'c0000000-0000-4000-8000-0000000000f1' and dues_centavos = 150050$$, 1, 'dues stored as integer centavos');
select tests.expect_rows($$update membership.membership_levels set active = false
  where id = 'c0000000-0000-4000-8000-0000000000f1'$$, 1, 'owner deactivates the level');
select tests.expect_count($$select count(*) from membership.membership_levels where id = 'c0000000-0000-4000-8000-0000000000f1'$$,
  1, 'inactive level stays in the officer list');
select tests.expect_error($$insert into membership.membership_levels (org_id, name, dues_centavos)
  values ('a0000000-0000-4000-8000-000000000001', 'Negative', -1)$$, '23514', 'negative dues rejected by the DB');
select tests.expect_error($$insert into membership.membership_levels (org_id, name, period)
  values ('a0000000-0000-4000-8000-000000000001', 'Weekly', 'week')$$, '23514', 'unknown period rejected by the DB');
select tests.expect_error($$insert into membership.membership_levels (org_id, name)
  values ('a0000000-0000-4000-8000-000000000001', 'Regular')$$, '23505', 'duplicate level name rejected');
select tests.expect_error($$insert into membership.membership_levels (org_id, name)
  values ('a0000000-0000-4000-8000-000000000002', 'Owner A in org B')$$, '42501', 'org A owner cannot create a level in org B');
select tests.expect_rows($$update membership.membership_levels set dues_centavos = 1
  where org_id = 'a0000000-0000-4000-8000-000000000002'$$, 0, 'org A owner cannot edit org B levels');
reset role;

\echo '== 2. Org admin manages levels'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000004', false) \g /dev/null
set role authenticated;
select tests.expect_rows($$insert into membership.membership_levels (org_id, name, dues_centavos, period, approval)
  values ('a0000000-0000-4000-8000-000000000002', 'Weekend Rider', 0, 'month', 'auto')$$, 1, 'admin inserts a level');
select tests.expect_rows($$update membership.membership_levels set dues_centavos = 9900
  where org_id = 'a0000000-0000-4000-8000-000000000002' and name = 'Weekend Rider'$$, 1, 'admin edits a level');
reset role;

\echo '== 3. Treasurer can read but not write'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from membership.membership_levels where org_id = 'a0000000-0000-4000-8000-000000000001'$$,
  5, 'treasurer reads all org levels, inactive included');
select tests.expect_error($$insert into membership.membership_levels (org_id, name)
  values ('a0000000-0000-4000-8000-000000000001', 'Treasurer Level')$$, '42501', 'treasurer cannot create a level');
select tests.expect_rows($$update membership.membership_levels set dues_centavos = 1
  where org_id = 'a0000000-0000-4000-8000-000000000001'$$, 0, 'treasurer cannot edit levels');
select tests.expect_rows($$delete from membership.membership_levels
  where id = 'c0000000-0000-4000-8000-0000000000f1'$$, 0, 'treasurer cannot delete levels');
reset role;

\echo '== 4. Member can read but not write'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000005', false) \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from membership.membership_levels where org_id = 'a0000000-0000-4000-8000-000000000001' and active$$,
  4, 'member reads active org levels');
select tests.expect_error($$insert into membership.membership_levels (org_id, name)
  values ('a0000000-0000-4000-8000-000000000001', 'Member Level')$$, '42501', 'member cannot create a level');
select tests.expect_rows($$update membership.membership_levels set active = true
  where org_id = 'a0000000-0000-4000-8000-000000000001'$$, 0, 'member cannot edit levels');
reset role;

\echo '== 5. Public join page sees active levels only'
set role anon;
select tests.expect_count($$select count(*) from membership.membership_levels where id = 'c0000000-0000-4000-8000-0000000000f1'$$,
  0, 'anon cannot see the inactive level');
select tests.expect_count($$select count(*) from membership.membership_levels where org_id = 'a0000000-0000-4000-8000-000000000001'$$,
  4, 'anon sees the active levels');
select tests.expect_error($$insert into membership.membership_levels (org_id, name)
  values ('a0000000-0000-4000-8000-000000000001', 'Anon Level')$$, '42501', 'anon cannot create a level');
reset role;

\echo '== 6. Levels are archived, never deleted (MEM-03-2 dropped the delete policy)'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
set role authenticated;
select tests.expect_rows($$delete from membership.membership_levels where id = 'c0000000-0000-4000-8000-000000000011'$$,
  0, 'owner cannot delete a level with members');
select tests.expect_rows($$delete from membership.membership_levels where id = 'c0000000-0000-4000-8000-0000000000f1'$$,
  0, 'owner cannot delete an unused level either');
reset role;

\echo '== 7. Platform admin is read-only'
insert into membership.user_roles (user_id, role) values ('b0000000-0000-4000-8000-000000000006', 'admin');
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000006', false) \g /dev/null
set role authenticated;
select tests.expect_error($$insert into membership.membership_levels (org_id, name)
  values ('a0000000-0000-4000-8000-000000000001', 'Platform Level')$$, '42501', 'platform admin cannot create a level');
reset role;

\echo '== ALL CHECKS PASSED'
rollback;
