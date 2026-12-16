-- Checks for MEM-07-4 (renewals & reminders: Polish), migration 20261216045427_renewals_polish.sql:
--   * format_plain_date() writes '31 Dec 2026' and format_php() '₱1,500.50' (2 decimals, commas)
--   * the daily job's status history reasons are plain words with dates as '31 Dec 2026': no ISO
--     dates, no status codes ('Grace period started: ...', 'Grace period ended: ...')
--   * a renewal.reminder outbox row carries subject and text with the amount in ₱ with 2 decimals
--     and the expiry date as '31 Dec 2026'; the raw fields stay
--   * the helper functions are not callable by anon
-- Run with: bash supabase/tests/run.sh renewals_polish (local throwaway Postgres only).
-- Runs in one transaction and rolls back.
--
-- Fixture org (fake data): T (a..31, grace 30, anniversary) with one yearly ₱1,500.50 level and
-- three members around Manila day 2031-03-10.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned

begin;

create schema tests;
grant usage on schema tests to anon, authenticated;

create function tests.expect_text(actual text, expected text, label text) returns text
language plpgsql as $$
begin
  if actual is distinct from expected then
    raise exception 'FAIL: % -> got %, expected %', label, actual, expected;
  end if;
  return 'PASS: ' || label;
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

\echo '== 1. Plain dates and pesos'
select tests.expect_text(membership.format_plain_date('2026-12-31'), '31 Dec 2026', '31 Dec 2026');
select tests.expect_text(membership.format_plain_date('2027-01-01'), '1 Jan 2027', 'no leading zero: 1 Jan 2027');
select tests.expect_text(membership.format_plain_date('2026-09-05'), '5 Sep 2026', 'Sep, not Sept');
set local lc_time = 'C';
select tests.expect_text(membership.format_plain_date('2028-02-29'), '29 Feb 2028', 'leap day');
select tests.expect_text(membership.format_php(150050), '₱1,500.50', 'centavos as ₱ with commas and 2 decimals');
select tests.expect_text(membership.format_php(50000), '₱500.00', 'whole pesos keep .00');
select tests.expect_text(membership.format_php(5), '₱0.05', 'five centavos');
select tests.expect_text(membership.format_php(1000000000), '₱10,000,000.00', 'the largest dues');
select tests.expect_text(membership.grace_ended_reason(1, '2026-12-31'),
  'Grace period ended: renewal not paid within 1 day after the expiry date, 31 Dec 2026', 'one grace day: "1 day"');
select tests.expect_text(membership.grace_ended_reason(0, '2026-12-31'),
  'Grace period ended: renewal not paid by the expiry date, 31 Dec 2026 (no grace period)', 'no grace period');

\echo '== 2. One run of the daily job'
insert into membership.organizations (id, slug, name, settings) values
  ('a0000000-0000-4000-8000-000000000031', 'polish-test-t', 'Polish Test T',
   '{"membership_year": "anniversary", "grace_days": 30, "directory_enabled": false, "plan": "free"}');
insert into membership.membership_levels (id, org_id, name, dues_centavos, period) values
  ('c0000000-0000-4000-8000-000000000311', 'a0000000-0000-4000-8000-000000000031', 'Regular', 150050, 'year');
insert into membership.members (id, org_id, email, full_name, member_no, level_id, status, joined_on, expires_on) values
  ('f0000000-0000-4000-8000-000000000311', 'a0000000-0000-4000-8000-000000000031', 'polish.due@example.com',
   'Dana Due Testcase', 'PTT-00001', 'c0000000-0000-4000-8000-000000000311', 'active', '2020-01-01', '2031-03-17'),
  ('f0000000-0000-4000-8000-000000000312', 'a0000000-0000-4000-8000-000000000031', 'polish.grace@example.com',
   'Gino Grace Testcase', 'PTT-00002', 'c0000000-0000-4000-8000-000000000311', 'active', '2020-01-01', '2031-03-09'),
  ('f0000000-0000-4000-8000-000000000313', 'a0000000-0000-4000-8000-000000000031', 'polish.lapsed@example.com',
   'Lara Lapsed Testcase', 'PTT-00003', 'c0000000-0000-4000-8000-000000000311', 'active', '2020-01-01', '2031-01-29');

select membership.process_org_renewals('a0000000-0000-4000-8000-000000000031', date '2031-03-10', 'schedule', null) \g /dev/null

select tests.expect_text((select string_agg(to_status || ': ' || reason, ' | ' order by member_id, changed_at, to_status)
  from membership.member_status_history where org_id = 'a0000000-0000-4000-8000-000000000031'),
  'grace: Grace period started: renewal not paid by the expiry date, 9 Mar 2031'
  || ' | grace: Grace period started: renewal not paid by the expiry date, 29 Jan 2031'
  || ' | lapsed: Grace period ended: renewal not paid within 30 days after the expiry date, 29 Jan 2031',
  'the job writes plain reasons with dates as 9 Mar 2031');
select tests.expect_count($$select count(*) from membership.member_status_history
  where org_id = 'a0000000-0000-4000-8000-000000000031'
    and (reason ~ '\d{4}-\d{2}-\d{2}' or reason ~ '(pending_payment|_)')$$, 0,
  'no ISO dates or status codes in the reasons');

select tests.expect_text((select payload ->> 'subject' from membership.outbox
  where org_id = 'a0000000-0000-4000-8000-000000000031' and template = 'renewal.reminder'),
  'Your Polish Test T membership ends on 17 Mar 2031', 'the 7-day reminder has a readable subject');
select tests.expect_text((select payload ->> 'text' from membership.outbox
  where org_id = 'a0000000-0000-4000-8000-000000000031' and template = 'renewal.reminder'),
  E'Hi Dana Due Testcase,\n\nYour Regular membership with Polish Test T (member no. PTT-00001) ends in 7 days, on 17 Mar 2031.\n\n'
  || 'Renewal invoice ' || (select invoice_no from membership.invoices where member_id = 'f0000000-0000-4000-8000-000000000311')
  || E': ₱1,500.50, due 17 Mar 2031.\n\nIf it is not paid by then, your membership moves to a grace period and lapses 30 days after the expiry date. Paying the invoice keeps it active.\n\n'
  || 'This is an automatic reminder from Polish Test T.',
  'the reminder text has the amount in ₱ with 2 decimals and the expiry date as 17 Mar 2031');
select tests.expect_count($$select count(*) from membership.outbox
  where org_id = 'a0000000-0000-4000-8000-000000000031' and template = 'renewal.reminder'
    and (payload ->> 'amount_centavos')::int = 150050 and payload ->> 'expires_on' = '2031-03-17'
    and (payload ->> 'milestone')::int = 7 and (payload ->> 'grace_days')::int = 30$$, 1,
  'the raw fields stay for code');

\echo '== 3. Access'
set role anon;
select tests.expect_count($$select count(*) from (values (has_function_privilege('membership.format_php(bigint)', 'execute'))) v (ok) where ok$$, 0,
  'anon cannot call the helpers');
reset role;

rollback;
