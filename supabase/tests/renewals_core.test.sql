-- Checks for MEM-07-1 (renewals & reminders: Core), migration 20261210121535_renewals_core.sql:
--   * who is due: active members on a non-lifetime level expiring today .. today + 30 (Manila)
--     get one open renewal invoice numbered from the org's invoice_no counter; lifetime,
--     archived, suspended, grace, already expired and 31+ days out get nothing
--   * reminders: one queued outbox email per member at 30, 7 and 0 days (a daily run over a
--     whole month sends exactly 3), a missed day still sends the milestone that was due
--   * idempotency: a second run on the same day creates no invoice, outbox row or number
--   * a voided or waived renewal is not re-issued; a paid renewal stops the reminders
--   * run_renewals() defaults to today in Asia/Manila; 31 December gets its day-0 reminder
--   * one member's error is recorded and skipped; the others are still processed
--   * access: only the service role runs the all-org job; officers run their own org; members,
--     other orgs' officers and anon cannot; officers read only their org's reminders and runs
-- Run with: bash supabase/tests/run.sh renewals_core (local throwaway Postgres only).
-- Runs in one transaction and rolls back.
--
-- Fixture org T (a..07, anniversary year) with its own levels and members, dated in 2030 so
-- the seed members (expiring around today) never mix in. Seed actors: Org A (a..01) owner b..01,
-- treasurer b..02, member b..05; Org B (a..02) owner b..03. b..01 is also made owner of org T.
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
-- Fixtures (as the superuser). Run day D = 2030-06-01.
-- ---------------------------------------------------------------------------------------------
insert into membership.organizations (id, slug, name, settings) values
  ('a0000000-0000-4000-8000-000000000007', 'renewal-test-club', 'Renewal Test Club',
   '{"membership_year": "anniversary", "grace_days": 30, "directory_enabled": false, "plan": "free"}');
insert into membership.org_roles (org_id, profile_id, role) values
  ('a0000000-0000-4000-8000-000000000007', 'b0000000-0000-4000-8000-000000000001', 'owner');

insert into membership.membership_levels (id, org_id, name, dues_centavos, period) values
  ('c0000000-0000-4000-8000-000000000071', 'a0000000-0000-4000-8000-000000000007', 'Yearly', 120000, 'year'),
  ('c0000000-0000-4000-8000-000000000072', 'a0000000-0000-4000-8000-000000000007', 'Monthly', 10050, 'month'),
  ('c0000000-0000-4000-8000-000000000073', 'a0000000-0000-4000-8000-000000000007', 'Lifetime', 900000, 'lifetime');

create temp table fx (key text, n int, level text, status text, expires_on date);
insert into fx values
  ('due30',     1, '71', 'active',    date '2030-07-01'),  -- 30 days: invoice + 30-day reminder
  ('due7',      2, '72', 'active',    date '2030-06-08'),  -- 7 days (monthly level)
  ('due0',      3, '71', 'active',    date '2030-06-01'),  -- expires today: day-0 reminder
  ('due15',     4, '71', 'active',    date '2030-06-16'),  -- 15 days: invoice + (late) 30-day reminder
  ('far31',     5, '71', 'active',    date '2030-07-02'),  -- 31 days: not yet
  ('lifetime',  6, '73', 'active',    date '2030-06-08'),  -- lifetime level: never
  ('archived',  7, '71', 'archived',  date '2030-06-08'),
  ('suspended', 8, '71', 'suspended', date '2030-06-08'),
  ('grace',     9, '71', 'grace',     date '2030-06-08'),
  ('expired',  10, '71', 'active',    date '2030-05-31'),  -- already past expiry: grace is MEM-07-2
  ('voided',   11, '71', 'active',    date '2030-06-20'),  -- renewal voided by an officer
  ('paid',     12, '71', 'active',    date '2030-06-20'),  -- renewal already paid
  ('broken',   13, '71', 'active',    date '2030-06-10');  -- a trigger makes this one fail

insert into membership.members (id, org_id, email, full_name, member_no, level_id, status, joined_on, expires_on)
select ('f0000000-0000-4000-8000-0000000000' || lpad(fx.n::text, 2, '0'))::uuid,
       'a0000000-0000-4000-8000-000000000007',
       fx.key || '.renewal@example.com', initcap(fx.key) || ' Testcase', 'RTC-' || lpad(fx.n::text, 5, '0'),
       ('c0000000-0000-4000-8000-0000000000' || fx.level)::uuid, fx.status, date '2029-01-01', fx.expires_on
from fx;

create temp table m as
select fx.key, ('f0000000-0000-4000-8000-0000000000' || lpad(fx.n::text, 2, '0'))::uuid as id from fx;
grant select on m to anon, authenticated;

-- Renewals that already exist for 'voided' and 'paid' (period_start = expiry + 1 day).
insert into membership.invoices (org_id, member_id, invoice_no, amount_centavos, due_on, period_start, period_end, status)
values
  ('a0000000-0000-4000-8000-000000000007', (select id from m where key = 'voided'), 'RTC-VOID', 120000,
   date '2030-06-20', date '2030-06-21', date '2031-06-20', 'void'),
  ('a0000000-0000-4000-8000-000000000007', (select id from m where key = 'paid'), 'RTC-PAID', 120000,
   date '2030-06-20', date '2030-06-21', date '2031-06-20', 'paid');

-- One member's invoice insert fails (stands in for any unexpected error).
create function tests.fail_for_broken() returns trigger language plpgsql as $$
begin
  if new.member_id = 'f0000000-0000-4000-8000-000000000013' then
    raise exception 'simulated failure' using errcode = 'XX999';
  end if;
  return new;
end;
$$;
create trigger tests_fail_for_broken before insert on membership.invoices
  for each row execute function tests.fail_for_broken();

create temp table t_org as select 'a0000000-0000-4000-8000-000000000007'::uuid as id;
grant select on t_org to anon, authenticated;

\echo '== 1. Pure rules'
select tests.expect_text($$select string_agg(coalesce(membership.renewal_milestone(d)::text, '-'), ',' order by d)
  from unnest(array[-1, 0, 1, 7, 8, 29, 30, 31]) d$$, '-,0,7,7,30,30,30,-', 'milestones for -1,0,1,7,8,29,30,31 days');
select tests.expect_text($$select membership.renewal_period_end(date '2030-01-01', 'year', 'calendar')::text$$,
  '2030-12-31', 'calendar year renewal ends 31 December');
select tests.expect_text($$select membership.renewal_period_end(date '2030-03-01', 'year', 'anniversary')::text$$,
  '2031-02-28', 'anniversary year renewal ends the day before the anniversary');
select tests.expect_text($$select membership.renewal_period_end(date '2030-01-31', 'month', 'anniversary')::text$$,
  '2030-02-27', 'monthly renewal from 31 Jan ends 27 Feb (31 Jan + 1 month - 1 day)');
select tests.expect_text($$select coalesce(membership.renewal_period_end(date '2030-01-01', 'lifetime', 'calendar')::text, 'null')$$,
  'null', 'lifetime has no period end');

\echo '== 2. First run on 2030-06-01 (service role / cron: no user)'
create temp table counters as select coalesce((select value from membership.org_counters
  where org_id = 'a0000000-0000-4000-8000-000000000007' and name = 'invoice_no'), 0) as inv_before;
grant select on counters to anon, authenticated;

select membership.run_renewals(date '2030-06-01') \g /dev/null

select tests.expect_text($$select string_agg(m.key, ',' order by m.key) from membership.invoices i join m on m.id = i.member_id
  where i.org_id = (select id from t_org) and i.status = 'open'$$,
  'due0,due15,due30,due7', 'open renewal invoices only for the active members due within 30 days');
select tests.expect_count($$select count(*) from membership.invoices i join m on m.id = i.member_id
  where m.key in ('far31', 'lifetime', 'archived', 'suspended', 'grace', 'expired', 'broken')$$,
  0, 'no invoice for 31 days out, lifetime, archived, suspended, grace, expired or the failing member');
select tests.expect_count($$select count(*) from membership.invoices i join m on m.id = i.member_id
  where m.key in ('voided', 'paid')$$, 2, 'a voided or paid renewal is not re-issued');
select tests.expect_text($$select string_agg(i.invoice_no, ',' order by i.invoice_no) from membership.invoices i
  where i.org_id = (select id from t_org) and i.status = 'open'$$,
  (select string_agg('INV-' || lpad((inv_before + g)::text, 5, '0'), ',' order by g) from counters, generate_series(1, 4) g),
  'invoice numbers come from the org''s invoice_no counter (next_number), no gaps');
select tests.expect_text($$select concat_ws('|', i.amount_centavos, i.due_on, i.period_start, i.period_end, i.status)
  from membership.invoices i where i.member_id = (select id from m where key = 'due30')$$,
  '120000|2030-07-01|2030-07-02|2031-07-01|open', 'yearly renewal: level dues, due on expiry, next anniversary year');
select tests.expect_text($$select concat_ws('|', i.amount_centavos, i.period_start, i.period_end)
  from membership.invoices i where i.member_id = (select id from m where key = 'due7')$$,
  '10050|2030-06-09|2030-07-08', 'monthly renewal: one month from the day after expiry');

select tests.expect_text($$select string_agg(m.key || ':' || (o.payload ->> 'milestone'), ',' order by m.key)
  from membership.outbox o join m on o.to_email = m.key || '.renewal@example.com'
  where o.org_id = (select id from t_org)$$,
  'due0:0,due15:30,due30:30,due7:7', 'one queued reminder per due member at its milestone');
select tests.expect_count($$select count(*) from membership.outbox o where o.org_id = (select id from t_org)
  and (o.template <> 'renewal.reminder' or o.status <> 'queued')$$, 0, 'reminders are queued renewal.reminder emails');
select tests.expect_text($$select concat_ws('|', o.payload ->> 'member_no', o.payload ->> 'level_name', o.payload ->> 'days_left',
  o.payload ->> 'expires_on', o.payload ->> 'amount_centavos', o.payload ->> 'invoice_no' like 'INV-%')
  from membership.outbox o where o.to_email = 'due15.renewal@example.com'$$,
  'RTC-00004|Yearly|15|2030-06-16|120000|t', 'the payload carries member, level, expiry, amount and invoice');
select tests.expect_count($$select count(*) from membership.renewal_reminders r
  where r.org_id = (select id from t_org) and r.outbox_id is not null and r.invoice_id is not null$$,
  4, 'each reminder is recorded with its outbox row and invoice');
select tests.expect_text($$select concat_ws('|', trigger, run_by is null, invoices_created, reminders_queued, failures,
  failure_details -> 0 ->> 'code') from membership.renewal_runs where org_id = (select id from t_org)$$,
  'schedule|t|4|4|1|XX999', 'the run is recorded: 4 invoices, 4 reminders, the failing member by code only');
select tests.expect_count($$select count(*) from membership.audit_log where org_id = (select id from t_org)
  and action = 'renewals.run' and actor_id is null$$, 1, 'one system audit row for the run');

\echo '== 3. Idempotency: run again the same day'
create temp table snap as select
  (select count(*) from membership.invoices) as invoices,
  (select count(*) from membership.outbox) as outbox,
  (select value from membership.org_counters where org_id = 'a0000000-0000-4000-8000-000000000007' and name = 'invoice_no') as counter;
grant select on snap to anon, authenticated;
select membership.run_renewals(date '2030-06-01') \g /dev/null
select membership.run_renewals(date '2030-06-01') \g /dev/null
select tests.expect_count($$select (select count(*) from membership.invoices) - invoices from snap$$, 0, 'second run: no new invoices');
select tests.expect_count($$select (select count(*) from membership.outbox) - outbox from snap$$, 0, 'second run: no new outbox rows');
select tests.expect_count($$select (select value from membership.org_counters where org_id = (select id from t_org)
  and name = 'invoice_no') - counter from snap$$, 0, 'second run: no invoice number used up');
select tests.expect_count($$select count(*) from membership.renewal_runs where org_id = (select id from t_org)
  and invoices_created = 0 and reminders_queued = 0$$, 2, 'the two later runs are recorded with 0 invoices and 0 reminders');

\echo '== 4. Every day for a month: exactly the 30, 7 and 0-day reminders'
drop trigger tests_fail_for_broken on membership.invoices;
select membership.run_renewals(d::date) from generate_series(date '2030-06-02', date '2030-07-03', interval '1 day') d \g /dev/null
select tests.expect_text($$select string_agg(r.milestone || '@' || r.sent_on, ',' order by r.sent_on)
  from membership.renewal_reminders r where r.member_id = (select id from m where key = 'due30')$$,
  '30@2030-06-01,7@2030-06-24,0@2030-07-01', 'due30: reminders on day 30, day 7 and day 0, nothing else');
select tests.expect_count($$select count(*) from membership.invoices where member_id = (select id from m where key = 'due30')$$,
  1, 'due30: still one renewal invoice');
select tests.expect_text($$select string_agg(r.milestone::text, ',' order by r.sent_on) from membership.renewal_reminders r
  where r.member_id = (select id from m where key = 'far31')$$, '30,7,0', 'far31 joins the next day and gets 30, 7, 0');
select tests.expect_text($$select string_agg(r.milestone::text, ',' order by r.sent_on) from membership.renewal_reminders r
  where r.member_id = (select id from m where key = 'broken')$$, '30,7,0', 'the member that failed is picked up the next day (late 30-day reminder, then 7 and 0)');
select tests.expect_count($$select count(*) from membership.outbox o join m on o.to_email = m.key || '.renewal@example.com'
  where m.key in ('lifetime', 'archived', 'suspended', 'grace', 'expired', 'voided', 'paid')$$,
  0, 'no reminder for lifetime, archived, suspended, grace, expired, voided or paid renewals');

\echo '== 5. Manila dates'
insert into membership.members (id, org_id, email, full_name, member_no, level_id, status, joined_on, expires_on) values
  ('f0000000-0000-4000-8000-000000000031', 'a0000000-0000-4000-8000-000000000007', 'yearend.renewal@example.com',
   'Yearend Testcase', 'RTC-00031', 'c0000000-0000-4000-8000-000000000071', 'active', date '2030-01-01', date '2030-12-31');
select membership.run_renewals(date '2030-12-30') \g /dev/null
select tests.expect_count($$select count(*) from membership.renewal_reminders
  where member_id = 'f0000000-0000-4000-8000-000000000031' and milestone = 0$$, 0, '31 Dec expiry: no day-0 reminder on 30 Dec');
select membership.run_renewals(date '2030-12-31') \g /dev/null
select tests.expect_text($$select sent_on::text from membership.renewal_reminders
  where member_id = 'f0000000-0000-4000-8000-000000000031' and milestone = 0$$, '2030-12-31', '31 Dec expiry: day-0 reminder on 31 Dec');
-- Added after the 2030 runs: since MEM-07-2 a run for a later day moves an expired member to grace.
insert into membership.members (id, org_id, email, full_name, member_no, level_id, status, joined_on, expires_on) values
  ('f0000000-0000-4000-8000-000000000032', 'a0000000-0000-4000-8000-000000000007', 'today.renewal@example.com',
   'Today Testcase', 'RTC-00032', 'c0000000-0000-4000-8000-000000000071', 'active', date '2020-01-01',
   (now() at time zone 'Asia/Manila')::date);
select tests.expect_text($$select (membership.run_renewals() ->> 'run_on') = ((now() at time zone 'Asia/Manila')::date)::text$$,
  'true', 'run_renewals() without a date runs for today in Asia/Manila');
select tests.expect_count($$select count(*) from membership.renewal_reminders
  where member_id = 'f0000000-0000-4000-8000-000000000032' and milestone = 0
    and sent_on = (now() at time zone 'Asia/Manila')::date$$, 1, 'a member expiring today (Manila) gets the day-0 reminder today');

\echo '== 6. Who may run the job'
set role anon;
select set_config('request.jwt.claim.sub', '', false) \g /dev/null
select tests.expect_error($$select membership.run_renewals()$$, '42501', 'anon cannot run the all-org job');
select tests.expect_error($$select membership.run_org_renewals('a0000000-0000-4000-8000-000000000007')$$, '42501', 'anon cannot run an org');
reset role;

set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
select tests.expect_error($$select membership.run_renewals()$$, '42501', 'an owner cannot run the all-org job');
select tests.expect_error($$select membership.process_org_renewals((select id from t_org), date '2031-01-01', 'manual', null)$$,
  '42501', 'the internal function is not callable (no back-dated runs)');
select tests.expect_text($$select (membership.run_org_renewals('a0000000-0000-4000-8000-000000000007') ->> 'run_on')
  = ((now() at time zone 'Asia/Manila')::date)::text$$, 'true', 'the owner runs today''s job for their org');
select tests.expect_count($$select count(*) from membership.renewal_runs where org_id = (select id from t_org)
  and trigger = 'manual' and run_by = 'b0000000-0000-4000-8000-000000000001'$$, 1, 'the manual run is recorded with who ran it');
select tests.expect_error($$select membership.run_org_renewals('a0000000-0000-4000-8000-000000000002')$$,
  '42501', 'an owner cannot run another org');

select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
select tests.expect_count($$select count(*) from (select membership.run_org_renewals('a0000000-0000-4000-8000-000000000001')) x$$,
  1, 'a treasurer runs their own org');
select tests.expect_error($$select membership.run_org_renewals('a0000000-0000-4000-8000-000000000007')$$,
  '42501', 'a treasurer cannot run an org they are not an officer of');

select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000005', false) \g /dev/null
select tests.expect_error($$select membership.run_org_renewals('a0000000-0000-4000-8000-000000000001')$$,
  '42501', 'a member cannot run their org');

\echo '== 7. Who sees reminders and runs (RLS)'
select tests.expect_count($$select count(*) from membership.renewal_reminders$$, 0, 'a member sees no reminders');
select tests.expect_count($$select count(*) from membership.renewal_runs$$, 0, 'a member sees no runs');

select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000003', false) \g /dev/null
select tests.expect_count($$select count(*) from membership.renewal_reminders where org_id <> 'a0000000-0000-4000-8000-000000000002'$$,
  0, 'Org B owner sees no other org''s reminders');
select tests.expect_count($$select count(*) from membership.renewal_runs where org_id <> 'a0000000-0000-4000-8000-000000000002'$$,
  0, 'Org B owner sees no other org''s runs');

reset role;
select count(*) as t_reminders from membership.renewal_reminders where org_id = 'a0000000-0000-4000-8000-000000000007' \gset
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
select tests.expect_count($$select count(*) from membership.renewal_reminders where org_id = (select id from t_org)$$,
  :t_reminders, 'the owner of org T sees all its reminders');
select tests.expect_error($$insert into membership.renewal_reminders (org_id, member_id, expires_on, milestone, days_left, sent_on)
  values ((select id from t_org), (select id from m where key = 'due30'), date '2030-07-01', 0, 0, date '2030-07-01')$$,
  '42501', 'officers cannot insert reminders directly');
select tests.expect_error($$delete from membership.renewal_reminders where org_id = (select id from t_org)$$,
  '42501', 'officers cannot delete reminders (that would re-send them)');
select tests.expect_error($$update membership.renewal_runs set failures = 0 where org_id = (select id from t_org)$$,
  '42501', 'officers cannot edit runs');
reset role;

rollback;
