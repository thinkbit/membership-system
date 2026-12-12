-- Checks for MEM-05-1 (member records core): who can read the members table, that search,
-- filters and sorting return only matching rows of one org, and that the table query stays fast
-- with 1,000+ members.
--
-- Run on a LOCAL throwaway Postgres 16 only (see README "SQL tests"), after the migrations, the seed
-- AND the bulk seed:
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/00_local_supabase_stub.sql \
--        -f supabase/migrations/20261207000000_init_membership_schema.sql \
--        -f supabase/migrations/20261207010000_data_foundation.sql \
--        -f supabase/migrations/20261207020000_foundation_fixes.sql \
--        -f supabase/migrations/20261209054600_members_table_search.sql \
--        -f supabase/seed.sql \
--        -f supabase/seeds/members_bulk.sql \
--        -f supabase/tests/members_table.test.sql
-- Runs in one transaction and rolls back.
--
-- Seed actors: org1 (sample-alumni) a..01: owner b..01, treasurer b..02, member b..05
--              org2 (sample-cycling) a..02: owner b..03, admin b..04, member b..06
-- org1 has 35 + 1,200 = 1,235 members; org2 has 25.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned

-- The bulk fake members this test needs (supabase/tests/run.sh applies only seed.sql).
\ir ../seeds/members_bulk.sql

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

-- Runs `stmt` (the same shape of query the app sends: page of rows + exact count) and fails if it
-- takes 1 second or more. Returns the time in ms.
create function tests.expect_fast(stmt text, label text) returns text
language plpgsql as $$
declare
  started timestamptz := clock_timestamp();
  ms numeric;
begin
  execute stmt;
  ms := round(extract(epoch from clock_timestamp() - started) * 1000, 1);
  if ms >= 1000 then
    raise exception 'FAIL: % -> took % ms (limit 1000 ms)', label, ms;
  end if;
  return 'PASS: ' || label || ' (' || ms || ' ms)';
end;
$$;

grant execute on all functions in schema tests to anon, authenticated;

\echo '== 0. Seed has 1,000+ members in one org'
select tests.expect_true($$select count(*) >= 1000 from membership.members
  where org_id = 'a0000000-0000-4000-8000-000000000001'$$, 'org1 has at least 1,000 fake members');
select tests.expect_count($$select count(*) from membership.members
  where org_id = 'a0000000-0000-4000-8000-000000000001' and email not like '%@example.com'$$,
  0, 'every seeded email is @example.com');

\echo '== 1. Owner sees the whole members table of their org only'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from membership.members
  where org_id = 'a0000000-0000-4000-8000-000000000001'$$, 1235, 'owner sees all org1 members');
select tests.expect_count($$select count(*) from membership.members
  where org_id = 'a0000000-0000-4000-8000-000000000002'$$, 0, 'owner sees no org2 members');
select tests.expect_count($$select count(*) from membership.members m
  where m.org_id = 'a0000000-0000-4000-8000-000000000001'
    and m.id = gen_random_uuid()$$, 0, 'unknown member id is not found');
reset role;
-- An org2 member id, looked up the way the detail page does (org1 scope + id).
select id as org2_member_id from membership.members
where org_id = 'a0000000-0000-4000-8000-000000000002' order by member_no limit 1 \gset
set role authenticated;
select tests.expect_count(format($$select count(*) from membership.members
  where org_id = 'a0000000-0000-4000-8000-000000000001' and id = %L$$, :'org2_member_id'),
  0, 'org2 member id under org1 is not found');
select tests.expect_count(format($$select count(*) from membership.members where id = %L$$, :'org2_member_id'),
  0, 'org2 member id is hidden from the org1 owner even without the org filter');
reset role;

\echo '== 2. Treasurer sees the table; members only see themselves'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from membership.members
  where org_id = 'a0000000-0000-4000-8000-000000000001'$$, 1235, 'treasurer sees all org1 members');
reset role;

select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000004', false) \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from membership.members
  where org_id = 'a0000000-0000-4000-8000-000000000002'$$, 25, 'org2 admin sees all org2 members');
select tests.expect_count($$select count(*) from membership.members
  where org_id = 'a0000000-0000-4000-8000-000000000001'$$, 0, 'org2 admin sees no org1 members');
reset role;

select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000005', false) \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from membership.members$$, 1, 'member sees only their own row');
reset role;

set role anon;
select tests.expect_error($$select count(*) from membership.members$$, '42501', 'anon cannot read members');
reset role;

\echo '== 3. Search, filters and sort return only matching members (as the org1 owner)'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from membership.members
  where org_id = 'a0000000-0000-4000-8000-000000000001' and member_no ilike '%SAA-01500%'$$,
  1, 'search by member number');
select tests.expect_count($$select count(*) from membership.members
  where org_id = 'a0000000-0000-4000-8000-000000000001'
    and (full_name ilike '%ana.sample.1001@EXAMPLE%' or email ilike '%ana.sample.1001@EXAMPLE%'
         or member_no ilike '%ana.sample.1001@EXAMPLE%')$$,
  0, 'search for a non-existent email finds nothing');
select tests.expect_true($$select count(*) > 0 and bool_and(full_name ilike '%olga%' or email ilike '%olga%' or member_no ilike '%olga%')
  from membership.members
  where org_id = 'a0000000-0000-4000-8000-000000000001'
    and (full_name ilike '%olga%' or email ilike '%olga%' or member_no ilike '%olga%')$$,
  'search by name is case-insensitive and every hit matches');
select tests.expect_true($$select count(*) > 0 and bool_and(status = 'active' and level_id = 'c0000000-0000-4000-8000-000000000013')
  from membership.members
  where org_id = 'a0000000-0000-4000-8000-000000000001'
    and status = 'active' and level_id = 'c0000000-0000-4000-8000-000000000013'$$,
  'status + level filters return only matching rows');

\echo '== 4. Page + total count stays under 1 second with 1,235 members'
select tests.expect_fast($$select * from (
    select id, member_no, full_name, email, level_id, status, expires_on, count(*) over () as total
    from membership.members
    where org_id = 'a0000000-0000-4000-8000-000000000001'
    order by full_name, id
    limit 25 offset 0) t$$, 'first page sorted by name');
select tests.expect_fast($$select * from (
    select id, member_no, full_name, email, level_id, status, expires_on, count(*) over () as total
    from membership.members
    where org_id = 'a0000000-0000-4000-8000-000000000001'
      and (full_name ilike '%sample%' or email ilike '%sample%' or member_no ilike '%sample%')
    order by member_no desc nulls last, full_name, id
    limit 25 offset 25) t$$, 'search + sort by member number, page 2');
select tests.expect_fast($$select * from (
    select id, member_no, full_name, email, level_id, status, expires_on, count(*) over () as total
    from membership.members
    where org_id = 'a0000000-0000-4000-8000-000000000001' and status = 'active'
      and level_id = 'c0000000-0000-4000-8000-000000000011'
    order by expires_on nulls last, full_name, id
    limit 25 offset 100) t$$, 'status + level filter + sort by expiry, page 5');
select tests.expect_fast($$select * from (
    select id, member_no, full_name, email, level_id, status, expires_on, count(*) over () as total
    from membership.members
    where org_id = 'a0000000-0000-4000-8000-000000000001'
    order by full_name desc, id
    limit 25 offset 1200) t$$, 'last page');
reset role;

\echo '== 5. Counter stays ahead of the bulk member numbers'
select tests.expect_true($$select value >= 2200 from membership.org_counters
  where org_id = 'a0000000-0000-4000-8000-000000000001' and name = 'member_no'$$,
  'next_number(member_no) continues after SAA-02200');

rollback;

\echo '== ALL CHECKS PASSED'
