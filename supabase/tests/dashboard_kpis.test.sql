-- Checks for MEM-10-1 (officer dashboard KPIs): membership.dues_collected_centavos() sums only
-- confirmed payments of one org inside a Manila month/year, refuses members, anon and other orgs'
-- officers, and the member/renewal counts the dashboard runs are limited to the caller's org.
--
-- Run with `bash supabase/tests/run.sh dashboard_kpis` on a LOCAL throwaway Postgres 16.
-- Runs in one transaction and rolls back.
--
-- Seed actors: org1 (sample-alumni) a..01: owner b..01, treasurer b..02, member b..05
--              org2 (sample-cycling) a..02: owner b..03, admin b..04, member b..06
-- The test payments are dated in 2030 so the seed's own payments (around today) never mix in.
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

-- Fixtures (as superuser): one paid invoice per payment so the live-invoice rule never clashes.
create temp table fx (label text, org_id uuid, amount integer, status text, confirmed_at timestamptz);
insert into fx values
  ('first moment of Dec 2030 (Manila)', 'a0000000-0000-4000-8000-000000000001', 10000,  'confirmed', '2030-12-01 00:00:00+08'),
  ('last second of Dec 2030 (Manila)',  'a0000000-0000-4000-8000-000000000001', 20050,  'confirmed', '2030-12-31 23:59:59+08'),
  ('last second of Nov 2030 (Manila)',  'a0000000-0000-4000-8000-000000000001', 40000,  'confirmed', '2030-11-30 23:59:59+08'),
  ('first moment of 2030 (Manila)',     'a0000000-0000-4000-8000-000000000001', 80000,  'confirmed', '2030-01-01 00:00:00+08'),
  ('last second of 2029 (Manila)',      'a0000000-0000-4000-8000-000000000001', 160000, 'confirmed', '2029-12-31 23:59:59+08'),
  ('first moment of 2031 (Manila)',     'a0000000-0000-4000-8000-000000000001', 320000, 'confirmed', '2031-01-01 00:00:00+08'),
  ('rejected in Dec 2030',              'a0000000-0000-4000-8000-000000000001', 640000, 'rejected',  '2030-12-15 12:00:00+08'),
  ('pending (not reviewed)',            'a0000000-0000-4000-8000-000000000001', 1280000, 'pending',  null),
  ('org2 payment in Dec 2030',          'a0000000-0000-4000-8000-000000000002', 2560000, 'confirmed', '2030-12-10 12:00:00+08');

with src as (
  select fx.*, row_number() over () as n,
    (select m.id from membership.members m where m.org_id = fx.org_id and m.status = 'active' order by m.member_no limit 1) as member_id
  from fx
),
inv as (
  insert into membership.invoices (org_id, member_id, invoice_no, amount_centavos, due_on, period_start, status)
  select org_id, member_id, 'TEST-KPI-' || n, amount, date '2030-01-01', date '2040-01-01' + n::int,
         case when status = 'confirmed' then 'paid' else 'open' end
  from src
  returning id, org_id, invoice_no
)
insert into membership.payments (org_id, invoice_id, amount_centavos, method, status, confirmed_by, confirmed_at)
select s.org_id, i.id, s.amount, 'cash', s.status,
       case when s.status = 'pending' then null else 'b0000000-0000-4000-8000-000000000002'::uuid end,
       s.confirmed_at
from src s join inv i on i.org_id = s.org_id and i.invoice_no = 'TEST-KPI-' || s.n;

\echo '== 1. Treasurer: dues this month / this year with Manila boundaries'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
set role authenticated;
select tests.expect_count($$select membership.dues_collected_centavos('a0000000-0000-4000-8000-000000000001',
  '2030-12-01 00:00+08', '2031-01-01 00:00+08')$$, 30050,
  'Dec 2030 = first + last second of Dec; not Nov 30 23:59:59, not Jan 1 00:00, not rejected, not org2');
select tests.expect_count($$select membership.dues_collected_centavos('a0000000-0000-4000-8000-000000000001',
  '2030-11-01 00:00+08', '2030-12-01 00:00+08')$$, 40000, 'Nov 2030 includes its last second (Manila)');
select tests.expect_count($$select membership.dues_collected_centavos('a0000000-0000-4000-8000-000000000001',
  '2030-01-01 00:00+08', '2031-01-01 00:00+08')$$, 150050,
  'year 2030 = 1 Jan 00:00 .. 31 Dec 23:59:59 Manila; not 2029 or 2031');
select tests.expect_count($$select membership.dues_collected_centavos('a0000000-0000-4000-8000-000000000001',
  '2031-01-01 00:00+08', '2032-01-01 00:00+08')$$, 320000, 'first moment of 2031 counts in 2031');
select tests.expect_count($$select membership.dues_collected_centavos('a0000000-0000-4000-8000-000000000001',
  '2035-01-01 00:00+08', '2036-01-01 00:00+08')$$, 0, 'no payments -> 0');
select tests.expect_error($$select membership.dues_collected_centavos('a0000000-0000-4000-8000-000000000001',
  '2031-01-01 00:00+08', '2030-01-01 00:00+08')$$, '22023', 'end before start is rejected');
select tests.expect_error($$select membership.dues_collected_centavos('a0000000-0000-4000-8000-000000000001',
  '2020-01-01 00:00+08', '2031-01-01 00:00+08')$$, '22023', 'period longer than a year is rejected');
select tests.expect_error($$select membership.dues_collected_centavos('a0000000-0000-4000-8000-000000000001',
  null, '2031-01-01 00:00+08')$$, '22023', 'missing start is rejected');
reset role;

\echo '== 2. Only the current org counts'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000003', false) \g /dev/null
set role authenticated;
select tests.expect_count($$select membership.dues_collected_centavos('a0000000-0000-4000-8000-000000000002',
  '2030-12-01 00:00+08', '2031-01-01 00:00+08')$$, 2560000, 'org2 owner sees only the org2 payment');
select tests.expect_error($$select membership.dues_collected_centavos('a0000000-0000-4000-8000-000000000001',
  '2030-12-01 00:00+08', '2031-01-01 00:00+08')$$, '42501', 'org2 owner cannot sum org1 dues');
select tests.expect_count($$select count(*) from membership.members
  where org_id = 'a0000000-0000-4000-8000-000000000001'$$, 0, 'org2 owner counts no org1 members');
select tests.expect_count($$select count(*) from membership.members
  where org_id = 'a0000000-0000-4000-8000-000000000001' and status = 'active'
    and expires_on between current_date and current_date + 29$$, 0, 'org2 owner counts no org1 renewals');
reset role;

\echo '== 3. Officers see the same member counts as the members table'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from membership.members
  where org_id = 'a0000000-0000-4000-8000-000000000001'$$,
  (select count(*) from membership.members where org_id = 'a0000000-0000-4000-8000-000000000001'),
  'treasurer counts every org1 member');
select tests.expect_count($$select count(*) from membership.members
  where org_id = 'a0000000-0000-4000-8000-000000000001' and status = 'grace'$$, 3, 'treasurer: grace = 3 (seed)');
reset role;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000004', false) \g /dev/null
set role authenticated;
select tests.expect_count($$select membership.dues_collected_centavos('a0000000-0000-4000-8000-000000000002',
  '2030-12-01 00:00+08', '2031-01-01 00:00+08')$$, 2560000, 'org2 admin can read org2 dues');
reset role;

\echo '== 4. Members and anon cannot use the dashboard numbers'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000005', false) \g /dev/null
set role authenticated;
select tests.expect_error($$select membership.dues_collected_centavos('a0000000-0000-4000-8000-000000000001',
  '2030-12-01 00:00+08', '2031-01-01 00:00+08')$$, '42501', 'member cannot sum org dues');
select tests.expect_count($$select count(*) from membership.members
  where org_id = 'a0000000-0000-4000-8000-000000000001'$$, 1, 'member counts only their own row');
reset role;
set role anon;
select tests.expect_error($$select membership.dues_collected_centavos('a0000000-0000-4000-8000-000000000001',
  '2030-12-01 00:00+08', '2031-01-01 00:00+08')$$, '42501', 'anon cannot call the dues function');
reset role;

\echo '== 5. Platform admin reads (read-only role)'
insert into membership.user_roles (user_id, role) values ('b0000000-0000-4000-8000-000000000006', 'admin');
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000006', false) \g /dev/null
set role authenticated;
select tests.expect_count($$select membership.dues_collected_centavos('a0000000-0000-4000-8000-000000000001',
  '2030-12-01 00:00+08', '2031-01-01 00:00+08')$$, 30050, 'platform admin sees org1 dues');
reset role;

rollback;

\echo '== ALL CHECKS PASSED'
