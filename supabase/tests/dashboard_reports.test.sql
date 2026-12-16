-- Checks for MEM-10-2 (officer dashboard reports): exact hand-counted numbers from known fake rows
-- for membership.dashboard_member_flow() (new vs lapsed per Manila month, last 12 months),
-- membership.dashboard_retention() (renewed / due to renew) and membership.dashboard_dues_ageing()
-- (overdue open invoices in 0-30 / 31-60 / over-60 day buckets, centavos), the same figures on the
-- seed data, and who may call them (officers and platform admins only; members, anon and other
-- orgs' officers get 42501).
--
-- Run with `bash supabase/tests/run.sh dashboard_reports` on a LOCAL throwaway Postgres 16.
-- Runs in one transaction and rolls back.
--
-- Fixtures live in three fresh orgs so their numbers never mix: F (member flow), R (retention) and
-- A (ageing). Each is also "another org" for the others. as_of is pinned to 2031-06-15 (Manila).
-- Seed actors: org1 owner b..01, org1 treasurer b..02, org2 owner b..03, org2 admin b..04,
--              org1 member b..05, org2 member b..06.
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

create function tests.expect_text(stmt text, expected text, label text) returns text
language plpgsql as $$
declare
  v text;
begin
  execute stmt into v;
  if v is distinct from expected then
    raise exception 'FAIL: % -> got %, expected %', label, v, expected;
  end if;
  return 'PASS: ' || label || ' (' || v || ')';
end;
$$;

grant execute on all functions in schema tests to anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- Fixtures (as the superuser)
-- ---------------------------------------------------------------------------------------------
insert into membership.organizations (id, slug, name, settings) values
  ('a0000000-0000-4000-8000-000000001001', 'reports-test-f', 'Reports Test F',
   '{"membership_year": "anniversary", "grace_days": 30, "directory_enabled": false, "plan": "free"}'),
  ('a0000000-0000-4000-8000-000000001002', 'reports-test-r', 'Reports Test R',
   '{"membership_year": "anniversary", "grace_days": 30, "directory_enabled": false, "plan": "free"}'),
  ('a0000000-0000-4000-8000-000000001003', 'reports-test-a', 'Reports Test A',
   '{"membership_year": "anniversary", "grace_days": 30, "directory_enabled": false, "plan": "free"}');
insert into membership.org_roles (org_id, profile_id, role) values
  ('a0000000-0000-4000-8000-000000001001', 'b0000000-0000-4000-8000-000000000001', 'owner'),
  ('a0000000-0000-4000-8000-000000001002', 'b0000000-0000-4000-8000-000000000001', 'owner'),
  ('a0000000-0000-4000-8000-000000001003', 'b0000000-0000-4000-8000-000000000001', 'owner'),
  ('a0000000-0000-4000-8000-000000001003', 'b0000000-0000-4000-8000-000000000002', 'treasurer');

-- Levels c..1<org><kind>: 1 yearly (₱1,200), 2 monthly (₱100), 3 lifetime (₱9,000).
insert into membership.membership_levels (id, org_id, name, dues_centavos, period)
select ('c0000000-0000-4000-8000-0000000' || o.n || l.n)::uuid,
       ('a0000000-0000-4000-8000-00000000' || o.n)::uuid, l.name, l.dues, l.period
from (values ('1001'), ('1002'), ('1003')) o (n)
cross join (values ('1', 'Yearly', 120000, 'year'), ('2', 'Monthly', 10000, 'month'),
                   ('3', 'Lifetime', 900000, 'lifetime')) l (n, name, dues, period);
-- Level id by org and kind.
create temp table lvl as
select o.n as org, l.n as kind,
       ('c0000000-0000-4000-8000-0000000' || o.n || l.n)::uuid as id
from (values ('1001'), ('1002'), ('1003')) o (n) cross join (values ('1'), ('2'), ('3')) l (n);

-- key, n, org, kind (level), status, joined_on, expires_on
create temp table fx (key text, n int, org text, kind text, status text, joined_on date, expires_on date);
insert into fx values
  -- Org F: new members by joined_on (Manila dates), and members who lapse.
  ('f_before',   1, '1001', '1', 'active',  date '2030-06-30', date '2031-06-29'), -- month before the window
  ('f_jul_a',    2, '1001', '1', 'active',  date '2030-07-01', date '2031-06-30'), -- Jul 2030
  ('f_jul_b',    3, '1001', '1', 'active',  date '2030-07-31', date '2031-07-30'), -- Jul 2030
  ('f_jan',      4, '1001', '1', 'active',  date '2031-01-15', date '2032-01-14'), -- Jan 2031
  ('f_today',    5, '1001', '1', 'active',  date '2031-06-15', date '2032-06-14'), -- Jun 2031 (as_of day)
  ('f_tomorrow', 6, '1001', '1', 'active',  date '2031-06-16', date '2032-06-15'), -- after as_of
  ('f_applied',  7, '1001', '1', 'applied', null,              null),              -- never joined
  ('f_lap_1',    8, '1001', '1', 'lapsed',  date '2020-01-01', date '2030-05-01'),
  ('f_lap_2',    9, '1001', '1', 'lapsed',  date '2020-01-01', date '2030-05-01'),
  ('f_lap_3',   10, '1001', '1', 'lapsed',  date '2020-01-01', date '2031-01-01'),
  ('f_lap_4',   11, '1001', '1', 'lapsed',  date '2020-01-01', date '2031-01-01'),
  ('f_lap_5',   12, '1001', '1', 'lapsed',  date '2020-01-01', date '2031-05-01'),
  ('f_lap_6',   13, '1001', '1', 'lapsed',  date '2020-01-01', date '2031-05-01'),
  ('f_imported',14, '1001', '1', 'lapsed',  date '2020-01-01', date '2031-03-01'),
  -- Org R: retention. Window for as_of 2031-06-15 = 2030-06-15 .. 2031-06-14.
  ('r_ontime',  21, '1002', '1', 'active',  date '2020-01-01', date '2031-08-31'), -- renewed (paid next period)
  ('r_grace',   22, '1002', '1', 'grace',   date '2020-01-01', date '2031-05-31'), -- due, still in grace
  ('r_lapsed',  23, '1002', '1', 'lapsed',  date '2020-01-01', date '2030-12-31'), -- due, renewal voided
  ('r_waived',  24, '1002', '1', 'active',  date '2020-01-01', date '2032-03-31'), -- renewed (waived)
  ('r_before',  25, '1002', '1', 'lapsed',  date '2020-01-01', date '2030-06-14'), -- ended a day before the window
  ('r_first',   26, '1002', '1', 'active',  date '2020-01-01', date '2031-06-15'), -- ended 2030-06-15: renewed
  ('r_today',   27, '1002', '1', 'active',  date '2020-01-01', date '2031-06-15'), -- ends today: not due yet
  ('r_nojob',   28, '1002', '1', 'active',  date '2020-01-01', date '2031-06-14'), -- ended yesterday, unpaid
  ('r_import',  29, '1002', '1', 'lapsed',  date '2020-01-01', date '2031-01-10'), -- no invoices at all
  ('r_life',    30, '1002', '3', 'active',  date '2020-01-01', null),              -- lifetime: never due
  ('r_monthly', 31, '1002', '2', 'active',  date '2020-01-01', date '2031-06-30'), -- monthly, renews each month
  ('r_mstop',   32, '1002', '2', 'lapsed',  date '2020-01-01', date '2031-04-30'), -- monthly, stopped in May
  ('r_early',   33, '1002', '1', 'active',  date '2020-01-01', date '2032-07-31'), -- ends next month, paid early
  ('r_applied', 34, '1002', '1', 'applied', null,              null),
  -- Org A: ageing (one member holds every invoice; periods differ so the live-invoice rule holds).
  ('a_member',  41, '1003', '1', 'active',  date '2020-01-01', date '2032-01-01');

insert into membership.members (id, org_id, email, full_name, member_no, level_id, status, joined_on, expires_on)
select ('f0000000-0000-4000-8000-0000000010' || lpad(fx.n::text, 2, '0'))::uuid,
       ('a0000000-0000-4000-8000-00000000' || fx.org)::uuid,
       replace(fx.key, '_', '.') || '.reports@example.com', initcap(replace(fx.key, '_', ' ')) || ' Reportcase',
       case when fx.status = 'applied' then null else 'RPT-' || lpad(fx.n::text, 5, '0') end,
       (select id from lvl where lvl.org = fx.org and lvl.kind = fx.kind), fx.status, fx.joined_on, fx.expires_on
from fx;

create temp table m as
select fx.key, fx.org, ('f0000000-0000-4000-8000-0000000010' || lpad(fx.n::text, 2, '0'))::uuid as id from fx;

-- Status history for org F lapses (the member inserts above wrote the initial rows "now", which
-- is years before the 2031 window, and initial rows never count as a lapse anyway).
insert into membership.member_status_history (org_id, member_id, from_status, to_status, reason, changed_at)
select 'a0000000-0000-4000-8000-000000001001', m.id, h.from_status, h.to_status, 'test', h.changed_at
from (values
  ('f_lap_1', 'grace', 'lapsed', timestamptz '2030-06-30 23:59:59+08'), -- Jun 2030: before the window
  ('f_lap_2', 'grace', 'lapsed', timestamptz '2030-07-01 00:00:00+08'), -- Jul 2030 (30 Jun 16:00 UTC)
  ('f_lap_3', 'grace', 'lapsed', timestamptz '2031-02-28 23:59:59+08'), -- Feb 2031
  ('f_lap_3', 'grace', 'lapsed', timestamptz '2031-02-10 08:00:00+08'), -- same member again in Feb: once
  ('f_lap_4', 'grace', 'lapsed', timestamptz '2031-03-01 00:00:00+08'), -- Mar 2031 (28 Feb 16:00 UTC)
  ('f_lap_4', 'active', 'grace', timestamptz '2031-04-02 00:00:00+08'), -- not a lapse
  ('f_lap_5', 'grace', 'lapsed', timestamptz '2031-06-15 23:59:59+08'), -- Jun 2031, last second of as_of
  ('f_lap_6', 'grace', 'lapsed', timestamptz '2031-06-16 00:00:00+08'), -- after as_of
  ('f_imported', null, 'lapsed', timestamptz '2031-04-10 12:00:00+08')  -- initial row: not a lapse
) h (key, from_status, to_status, changed_at)
join m on m.key = h.key;
-- Another org's lapse in Apr 2031 must not show up in org F.
insert into membership.member_status_history (org_id, member_id, from_status, to_status, reason, changed_at)
select 'a0000000-0000-4000-8000-000000001002', m.id, 'grace', 'lapsed', 'test', timestamptz '2031-04-20 10:00:00+08'
from m where m.key = 'r_lapsed';

-- Org R invoices: key, n, status, period_start, period_end, due_on.
insert into membership.invoices (org_id, member_id, invoice_no, amount_centavos, due_on, period_start, period_end, status, waived_reason)
select 'a0000000-0000-4000-8000-000000001002', m.id, 'RPT-INV-' || i.n, 120000, i.due_on, i.ps, i.pe, i.status,
       case when i.status = 'waived' then 'Board-approved waiver (test).' end
from (values
  ('r_ontime',  1, 'paid',   date '2029-09-01', date '2030-08-31', date '2029-09-01'),
  ('r_ontime',  2, 'paid',   date '2030-09-01', date '2031-08-31', date '2030-08-31'),
  ('r_grace',   3, 'paid',   date '2030-06-01', date '2031-05-31', date '2030-06-01'),
  ('r_grace',   4, 'open',   date '2031-06-01', date '2032-05-31', date '2031-05-31'),
  ('r_lapsed',  5, 'paid',   date '2030-01-01', date '2030-12-31', date '2030-01-01'),
  ('r_lapsed',  6, 'void',   date '2031-01-01', date '2031-12-31', date '2030-12-31'),
  ('r_waived',  7, 'paid',   date '2030-04-01', date '2031-03-31', date '2030-04-01'),
  ('r_waived',  8, 'waived', date '2031-04-01', date '2032-03-31', date '2031-03-31'),
  ('r_before',  9, 'paid',   date '2029-06-15', date '2030-06-14', date '2029-06-15'),
  ('r_first',  10, 'paid',   date '2029-06-16', date '2030-06-15', date '2029-06-16'),
  ('r_first',  11, 'paid',   date '2030-06-16', date '2031-06-15', date '2030-06-15'),
  ('r_today',  12, 'paid',   date '2030-06-16', date '2031-06-15', date '2030-06-16'),
  ('r_nojob',  13, 'paid',   date '2030-06-15', date '2031-06-14', date '2030-06-15'),
  ('r_life',   14, 'paid',   null,              null,              date '2030-01-01'),
  ('r_monthly',15, 'paid',   date '2031-03-01', date '2031-03-31', date '2031-03-01'),
  ('r_monthly',16, 'paid',   date '2031-04-01', date '2031-04-30', date '2031-03-31'),
  ('r_monthly',17, 'paid',   date '2031-05-01', date '2031-05-31', date '2031-04-30'),
  ('r_monthly',18, 'paid',   date '2031-06-01', date '2031-06-30', date '2031-05-31'),
  ('r_mstop',  19, 'paid',   date '2031-03-01', date '2031-03-31', date '2031-03-01'),
  ('r_mstop',  20, 'paid',   date '2031-04-01', date '2031-04-30', date '2031-03-31'),
  ('r_mstop',  21, 'open',   date '2031-05-01', date '2031-05-31', date '2031-04-30'),
  ('r_early',  22, 'paid',   date '2030-08-01', date '2031-07-31', date '2030-08-01'),
  ('r_early',  23, 'paid',   date '2031-08-01', date '2032-07-31', date '2031-06-01')
) i (key, n, status, ps, pe, due_on)
join m on m.key = i.key;

-- Org A invoices (as_of 2031-06-15): amount, due_on, status.
insert into membership.invoices (org_id, member_id, invoice_no, amount_centavos, due_on, period_start, period_end, status, waived_reason)
select 'a0000000-0000-4000-8000-000000001003', m.id, 'AGE-INV-' || i.n, i.amount, i.due_on,
       date '2040-01-01' + i.n, null, i.status,
       case when i.status = 'waived' then 'Board-approved waiver (test).' end
from (values
  ( 1,  11111, date '2031-06-15', 'open'),   -- due today: not overdue
  ( 2,  22222, date '2031-06-16', 'open'),   -- due tomorrow: not overdue
  ( 3,  10000, date '2031-06-14', 'open'),   -- 1 day   -> 0-30
  ( 4,  20050, date '2031-05-16', 'open'),   -- 30 days -> 0-30
  ( 5,  30000, date '2031-05-15', 'open'),   -- 31 days -> 31-60
  ( 6,  40000, date '2031-04-16', 'open'),   -- 60 days -> 31-60
  ( 7,  50000, date '2031-04-15', 'open'),   -- 61 days -> over 60
  ( 8,  60025, date '2026-01-01', 'open'),   -- years   -> over 60 (also overdue today)
  ( 9, 700000, date '2031-05-01', 'paid'),   -- settled: not counted
  (10, 800000, date '2031-05-01', 'void'),
  (11, 900000, date '2031-05-01', 'waived')
) i (n, amount, due_on, status)
cross join m where m.key = 'a_member';

\echo '== 1. Member flow: new vs lapsed per Manila month (org F, as_of 2031-06-15)'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
set role authenticated;
select tests.expect_text($$select string_agg(to_char(month, 'YYYY-MM') || ':' || new_members || '/' || lapsed_members, ' ' order by month)
  from membership.dashboard_member_flow('a0000000-0000-4000-8000-000000001001', '2031-06-15')$$,
  '2030-07:2/1 2030-08:0/0 2030-09:0/0 2030-10:0/0 2030-11:0/0 2030-12:0/0 2031-01:1/0 2031-02:0/1 2031-03:0/1 2031-04:0/0 2031-05:0/0 2031-06:1/1',
  'all 12 months, oldest first, hand counts (new/lapsed)');
select tests.expect_text($$select count(*)::text from membership.dashboard_member_flow('a0000000-0000-4000-8000-000000001001', '2031-06-15')$$,
  '12', 'always 12 months');
select tests.expect_text($$select sum(new_members) || ' new, ' || sum(lapsed_members) || ' lapsed'
  from membership.dashboard_member_flow('a0000000-0000-4000-8000-000000001001', '2031-06-15')$$,
  '4 new, 4 lapsed',
  'totals: not 30 Jun 2030, not after as_of, not applied; lapses at Manila month edges, one per member per month, no initial rows');
select tests.expect_text($$select to_char(min(month), 'YYYY-MM-DD') || '..' || to_char(max(month), 'YYYY-MM-DD')
  from membership.dashboard_member_flow('a0000000-0000-4000-8000-000000001001', '2031-01-01')$$,
  '2030-02-01..2031-01-01', 'window follows as_of across a year end');
select tests.expect_text($$select sum(new_members) || '/' || sum(lapsed_members)
  from membership.dashboard_member_flow('a0000000-0000-4000-8000-000000001002', '2031-06-15')$$,
  '0/1', 'org R: its own lapse only (Apr 2031); org F numbers do not leak');
reset role;

\echo '== 2. Retention: renewed / due to renew (org R, window 2030-06-15 .. 2031-06-14)'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
set role authenticated;
select tests.expect_text($$select window_start || '..' || window_end || ' renewed ' || renewed_members || ' of ' || due_members
  from membership.dashboard_retention('a0000000-0000-4000-8000-000000001002', '2031-06-15')$$,
  '2030-06-15..2031-06-14 renewed 4 of 9',
  'due: ontime, grace, lapsed, waived, first, nojob, import, monthly, mstop; renewed: ontime, waived, first, monthly');
select tests.expect_text($$select renewed_members || ' of ' || due_members
  from membership.dashboard_retention('a0000000-0000-4000-8000-000000001002', '2031-06-16')$$,
  '3 of 10', 'a day later: terms ending 2031-06-15 are due and not renewed (r_today joins, r_first flips to not renewed)');
select tests.expect_text($$select renewed_members || ' of ' || due_members
  from membership.dashboard_retention('a0000000-0000-4000-8000-000000001003', '2031-06-15')$$,
  '0 of 0', 'org A: nobody due -> 0 of 0 (no division in SQL)');
reset role;

\echo '== 3. Dues ageing: overdue open invoices (org A, as_of 2031-06-15)'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
set role authenticated;
select tests.expect_text($$select string_agg(bucket || ':' || invoice_count || ':' || total_centavos, ' ')
  from membership.dashboard_dues_ageing('a0000000-0000-4000-8000-000000001003', '2031-06-15')$$,
  '0-30:2:30050 31-60:2:70000 over-60:2:110025',
  'treasurer: 1 and 30 days -> 0-30, 31 and 60 -> 31-60, 61+ -> over 60; due today/tomorrow, paid, void, waived excluded');
select tests.expect_text($$select string_agg(bucket || ':' || invoice_count || ':' || total_centavos, ' ')
  from membership.dashboard_dues_ageing('a0000000-0000-4000-8000-000000001003', '2031-06-16')$$,
  '0-30:2:21111 31-60:2:50050 over-60:3:150025', 'one day later every invoice moves on by a day');
select tests.expect_text($$select string_agg(bucket || ':' || invoice_count || ':' || total_centavos, ' ')
  from membership.dashboard_dues_ageing('a0000000-0000-4000-8000-000000001003')$$,
  '0-30:0:0 31-60:0:0 over-60:1:60025', 'as_of defaults to today in Manila (only the Jan 2026 invoice is overdue now)');
select tests.expect_error($$select * from membership.dashboard_dues_ageing('a0000000-0000-4000-8000-000000001001', '2031-06-15')$$,
  '42501', 'treasurer of org A only: org F refused');
reset role;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
set role authenticated;
select tests.expect_text($$select string_agg(bucket || ':' || invoice_count || ':' || total_centavos, ' ')
  from membership.dashboard_dues_ageing('a0000000-0000-4000-8000-000000001001', '2031-06-15')$$,
  '0-30:0:0 31-60:0:0 over-60:0:0', 'org without invoices: three empty buckets');
reset role;

\echo '== 4. Seed data: same numbers as a hand count with plain SQL (org1, today)'
select coalesce(sum(i.amount_centavos), 0) as seed_overdue_total,
       count(*) as seed_overdue_count
from membership.invoices i
where i.org_id = 'a0000000-0000-4000-8000-000000000001' and i.status = 'open'
  and i.due_on < (now() at time zone 'Asia/Manila')::date \gset
select count(*) as seed_lapsed from membership.members
where org_id = 'a0000000-0000-4000-8000-000000000001' and status = 'lapsed' \gset
select to_char(now() at time zone 'Asia/Manila' - interval '30 days', 'YYYY-MM') as seed_lapse_month \gset
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
set role authenticated;
select tests.expect_text($$select sum(invoice_count) || ':' || sum(total_centavos)
  from membership.dashboard_dues_ageing('a0000000-0000-4000-8000-000000000001')$$,
  :'seed_overdue_count' || ':' || :'seed_overdue_total', 'seed: overdue count and ₱ total = plain SQL count');
select tests.expect_text($$select coalesce(sum(lapsed_members) filter (where to_char(month, 'YYYY-MM') = $$ || quote_literal(:'seed_lapse_month') || $$), 0)::text
  from membership.dashboard_member_flow('a0000000-0000-4000-8000-000000000001')$$,
  :'seed_lapsed', 'seed: every lapsed member is counted in the month they lapsed (30 days ago)');
select tests.expect_text($$select sum(new_members)::text from membership.dashboard_member_flow('a0000000-0000-4000-8000-000000000001')$$,
  '0', 'seed: nobody joined in the last 12 months (seed joined dates are 400+ days ago)');
reset role;

\echo '== 5. Who may call the report functions'
-- Org1 member.
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000005', false) \g /dev/null
set role authenticated;
select tests.expect_error($$select * from membership.dashboard_member_flow('a0000000-0000-4000-8000-000000000001')$$, '42501', 'member: flow refused');
select tests.expect_error($$select * from membership.dashboard_retention('a0000000-0000-4000-8000-000000000001')$$, '42501', 'member: retention refused');
select tests.expect_error($$select * from membership.dashboard_dues_ageing('a0000000-0000-4000-8000-000000000001')$$, '42501', 'member: ageing refused');
reset role;
-- Org2 owner and admin on org1 / org A.
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000003', false) \g /dev/null
set role authenticated;
select tests.expect_error($$select * from membership.dashboard_member_flow('a0000000-0000-4000-8000-000000000001')$$, '42501', 'other org owner: flow refused');
select tests.expect_error($$select * from membership.dashboard_retention('a0000000-0000-4000-8000-000000000001')$$, '42501', 'other org owner: retention refused');
select tests.expect_error($$select * from membership.dashboard_dues_ageing('a0000000-0000-4000-8000-000000000001')$$, '42501', 'other org owner: ageing refused');
select tests.expect_text($$select count(*)::text from membership.dashboard_dues_ageing('a0000000-0000-4000-8000-000000000002')$$,
  '3', 'org2 owner reads their own org');
reset role;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000004', false) \g /dev/null
set role authenticated;
select tests.expect_error($$select * from membership.dashboard_dues_ageing('a0000000-0000-4000-8000-000000001003', '2031-06-15')$$, '42501', 'other org admin: org A ageing refused');
select tests.expect_error($$select * from membership.dashboard_member_flow(null)$$, '42501', 'null org refused');
reset role;
-- Anon.
set role anon;
select tests.expect_error($$select * from membership.dashboard_member_flow('a0000000-0000-4000-8000-000000000001')$$, '42501', 'anon: flow refused');
select tests.expect_error($$select * from membership.dashboard_retention('a0000000-0000-4000-8000-000000000001')$$, '42501', 'anon: retention refused');
select tests.expect_error($$select * from membership.dashboard_dues_ageing('a0000000-0000-4000-8000-000000000001')$$, '42501', 'anon: ageing refused');
reset role;
-- Platform admin (read-only role) sees the same numbers as the owner.
insert into membership.user_roles (user_id, role) values ('b0000000-0000-4000-8000-000000000006', 'admin');
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000006', false) \g /dev/null
set role authenticated;
select tests.expect_text($$select renewed_members || ' of ' || due_members
  from membership.dashboard_retention('a0000000-0000-4000-8000-000000001002', '2031-06-15')$$,
  '4 of 9', 'platform admin: same retention as the owner');
select tests.expect_text($$select sum(total_centavos)::text
  from membership.dashboard_dues_ageing('a0000000-0000-4000-8000-000000001003', '2031-06-15')$$,
  '210075', 'platform admin: same ageing total as the treasurer');
reset role;

rollback;

\echo '== ALL CHECKS PASSED'
