-- Checks for MEM-07-2 (renewals & reminders: Complete), migration 20261215031721_renewals_grace_lapse.sql:
--   * an active member past the expiry date moves to grace; a grace member lapses the day after
--     the org's grace days end (expiry + grace days); far-overdue members go active -> grace ->
--     lapsed in one run; grace_days = 0 lapses the day after expiry; lifetime, suspended, archived
--     and not-yet-expired members are never moved
--   * a daily walk: grace the day after expiry, still grace on the last grace day, lapsed the next
--   * changing one org's grace days from 30 to 15 lapses its members earlier; another org with
--     30 days keeps its member in grace
--   * every automatic change is in member_status_history with its reason ('Grace period started:
--     ...', 'Grace period ended: ...'; plain words since MEM-07-4); renewal_runs and the run
--     result count them
--   * running the step twice on the same day changes nothing the second time
--   * confirming the renewal payment of a grace member returns them to active with a new expiry
--     and they never lapse; of a lapsed member reinstates them (also when the renewal period is
--     already over: the membership restarts today)
--   * officers' manual runs record who changed the status; members cannot run it
-- Run with: bash supabase/tests/run.sh renewals_grace_lapse (local throwaway Postgres only).
-- Runs in one transaction and rolls back.
--
-- Fixture orgs (fake data): P (a..21, grace 30, anniversary), Q (a..22, grace 30), R (a..23,
-- grace 15, members dated 2030 for the daily walk), S (a..24, grace 0). Seed actor b..01 is made
-- owner of P; b..05 is a plain member (of seed org A).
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
-- Fixtures (as the superuser). D = today in Manila.
-- ---------------------------------------------------------------------------------------------
select (now() at time zone 'Asia/Manila')::date as d \gset

insert into membership.organizations (id, slug, name, settings) values
  ('a0000000-0000-4000-8000-000000000021', 'grace-test-p', 'Grace Test P',
   '{"membership_year": "anniversary", "grace_days": 30, "directory_enabled": false, "plan": "free"}'),
  ('a0000000-0000-4000-8000-000000000022', 'grace-test-q', 'Grace Test Q',
   '{"membership_year": "anniversary", "grace_days": 30, "directory_enabled": false, "plan": "free"}'),
  ('a0000000-0000-4000-8000-000000000023', 'grace-test-r', 'Grace Test R',
   '{"membership_year": "anniversary", "grace_days": 15, "directory_enabled": false, "plan": "free"}'),
  ('a0000000-0000-4000-8000-000000000024', 'grace-test-s', 'Grace Test S',
   '{"membership_year": "anniversary", "grace_days": 0, "directory_enabled": false, "plan": "free"}');
insert into membership.org_roles (org_id, profile_id, role) values
  ('a0000000-0000-4000-8000-000000000021', 'b0000000-0000-4000-8000-000000000001', 'owner');

-- One yearly, monthly and lifetime level per org: c..<org><1|2|3>.
insert into membership.membership_levels (id, org_id, name, dues_centavos, period)
select ('c0000000-0000-4000-8000-000000002' || o.n || l.n)::uuid,
       ('a0000000-0000-4000-8000-0000000000' || o.n::text)::uuid, l.name, l.dues, l.period
from (values ('21'), ('22'), ('23'), ('24')) o (n)
cross join (values ('1', 'Yearly', 120000, 'year'), ('2', 'Monthly', 10000, 'month'),
                   ('3', 'Lifetime', 900000, 'lifetime')) l (n, name, dues, period);

-- key, org, level, status, expires_on
create temp table fx (key text, n int, org text, level text, status text, expires_on date);
insert into fx values
  ('p_due',        1, '21', '1', 'active',    :'d'::date - 1),   -- expired yesterday -> grace
  ('p_old',        2, '21', '1', 'active',    :'d'::date - 40),  -- missed the whole grace -> lapsed
  ('p_grace20',    3, '21', '1', 'grace',     :'d'::date - 20),  -- day 20 of 30 -> stays grace
  ('p_grace30',    4, '21', '1', 'grace',     :'d'::date - 30),  -- last day of grace -> stays grace
  ('p_grace31',    5, '21', '1', 'grace',     :'d'::date - 31),  -- grace over -> lapsed
  ('p_today',      6, '21', '1', 'active',    :'d'::date),       -- expires today: still active
  ('p_life',       7, '21', '3', 'active',    null),             -- lifetime: never
  ('p_susp',       8, '21', '1', 'suspended', :'d'::date - 50),
  ('p_arch',       9, '21', '1', 'archived',  :'d'::date - 50),
  ('p_lapsed',    10, '21', '1', 'lapsed',    :'d'::date - 90),  -- already lapsed: unchanged
  ('p_pay_grace', 11, '21', '1', 'grace',     :'d'::date - 3),   -- pays during grace
  ('p_pay_lap',   12, '21', '1', 'lapsed',    :'d'::date - 60),  -- pays after lapsing (period still running)
  ('p_pay_lapm',  13, '21', '2', 'lapsed',    :'d'::date - 45),  -- monthly: renewal period already over
  ('q_grace20',   14, '22', '1', 'grace',     :'d'::date - 20),  -- org Q keeps 30 days
  ('r_walk',      15, '23', '1', 'active',    date '2030-06-30'),-- daily walk, 15 grace days
  ('s_zero',      16, '24', '1', 'active',    :'d'::date - 1);   -- 0 grace days

insert into membership.members (id, org_id, email, full_name, member_no, level_id, status, joined_on, expires_on)
select ('f0000000-0000-4000-8000-0000000001' || lpad(fx.n::text, 2, '0'))::uuid,
       ('a0000000-0000-4000-8000-0000000000' || fx.org)::uuid,
       replace(fx.key, '_', '.') || '.grace@example.com', initcap(replace(fx.key, '_', ' ')) || ' Testcase',
       'GTC-' || lpad(fx.n::text, 5, '0'),
       ('c0000000-0000-4000-8000-000000002' || fx.org || fx.level)::uuid, fx.status, date '2020-01-01', fx.expires_on
from fx;

create temp table m as
select fx.key, ('f0000000-0000-4000-8000-0000000001' || lpad(fx.n::text, 2, '0'))::uuid as id from fx;
grant select on m to anon, authenticated;

-- History written by the job only (the inserts above wrote the initial rows).
create temp view job_history as
select m.key, h.from_status, h.to_status, h.reason, h.changed_by, h.changed_at
from membership.member_status_history h join m on m.id = h.member_id
where h.from_status is not null;
grant select on job_history to anon, authenticated;

-- Open renewal invoices (period starts the day after expiry) for the members who pay.
insert into membership.invoices (org_id, member_id, invoice_no, amount_centavos, due_on, period_start, period_end, status)
values
  ('a0000000-0000-4000-8000-000000000021', (select id from m where key = 'p_pay_grace'), 'GTC-INV-1', 120000,
   :'d'::date - 3, :'d'::date - 2, (:'d'::date - 2 + interval '1 year' - interval '1 day')::date, 'open'),
  ('a0000000-0000-4000-8000-000000000021', (select id from m where key = 'p_pay_lap'), 'GTC-INV-2', 120000,
   :'d'::date - 60, :'d'::date - 59, (:'d'::date - 59 + interval '1 year' - interval '1 day')::date, 'open'),
  ('a0000000-0000-4000-8000-000000000021', (select id from m where key = 'p_pay_lapm'), 'GTC-INV-3', 10000,
   :'d'::date - 45, :'d'::date - 44, (:'d'::date - 44 + interval '1 month' - interval '1 day')::date, 'open');
insert into membership.payments (org_id, invoice_id, amount_centavos, method, reference_no, status)
select i.org_id, i.id, i.amount_centavos, 'cash', null, 'pending'
from membership.invoices i where i.invoice_no like 'GTC-INV-%';

\echo '== 1. Pure rules'
select tests.expect_text($$select membership.grace_ends_on(date '2026-01-31', 30)::text$$, '2026-03-02',
  'grace ends 30 days after expiry (across February)');
select tests.expect_text($$select membership.grace_ends_on(date '2026-12-31', 0)::text$$, '2026-12-31',
  '0 grace days: grace ends on the expiry date');
select tests.expect_text($$select membership.org_grace_days('{"grace_days": 15}')::text$$, '15', 'grace days from settings');
select tests.expect_text($$select membership.org_grace_days('{}')::text$$, '30', 'grace days default to 30');

\echo '== 2. One run for today'
select membership.process_org_renewals('a0000000-0000-4000-8000-000000000021', :'d'::date, 'schedule', null) as p_run \gset
select tests.expect_text($$select ('$$ || :'p_run' || $$'::jsonb ->> 'moved_to_grace') || ' ' || ('$$ || :'p_run' || $$'::jsonb ->> 'lapsed')$$,
  '2 2', 'the run result counts 2 moved to grace (p_due, p_old) and 2 lapsed (p_old, p_grace31)');
select tests.expect_text($$select status from membership.members where id = (select id from m where key = 'p_due')$$,
  'grace', 'expired yesterday without paying: grace');
select tests.expect_text($$select reason from job_history where key = 'p_due' and to_status = 'grace'$$,
  'Grace period started: renewal not paid by the expiry date, ' || to_char(:'d'::date - 1, 'FMDD Mon YYYY'), 'the move to grace is in the history with its reason');
select tests.expect_text($$select status from membership.members where id = (select id from m where key = 'p_old')$$,
  'lapsed', '40 days overdue: lapsed in the same run');
select tests.expect_text($$select string_agg(from_status || '>' || to_status, ',' order by changed_at, to_status)
  from job_history where key = 'p_old'$$, 'active>grace,grace>lapsed', 'through grace, never active -> lapsed directly');
select tests.expect_text($$select reason from job_history where key = 'p_old' and to_status = 'lapsed'$$,
  'Grace period ended: renewal not paid within 30 days after the expiry date, ' || to_char(:'d'::date - 40, 'FMDD Mon YYYY'), 'the lapse reason names the grace days');
select tests.expect_text($$select string_agg(key || '=' || status, ',' order by key) from membership.members mm join m using (id)
  where key in ('p_grace20', 'p_grace30', 'p_grace31')$$,
  'p_grace20=grace,p_grace30=grace,p_grace31=lapsed', 'grace members lapse only after the 30 grace days');
select tests.expect_text($$select string_agg(key || '=' || status, ',' order by key) from membership.members mm join m using (id)
  where key in ('p_today', 'p_life', 'p_susp', 'p_arch', 'p_lapsed')$$,
  'p_arch=archived,p_lapsed=lapsed,p_life=active,p_susp=suspended,p_today=active',
  'expiring today, lifetime, suspended, archived and lapsed members are not moved');
select tests.expect_count($$select count(*) from job_history where key in ('p_today', 'p_life', 'p_susp', 'p_arch', 'p_lapsed', 'p_grace20', 'p_grace30')$$,
  0, 'and get no history rows');
select tests.expect_count($$select count(*) from job_history where changed_by is not null$$, 0,
  'the daily job records no person as the changer');
select tests.expect_text($$select moved_to_grace || ' ' || lapsed || ' ' || failures from membership.renewal_runs
  where org_id = 'a0000000-0000-4000-8000-000000000021'$$, '2 2 0', 'renewal_runs records the counts');
select tests.expect_count($$select count(*) from membership.audit_log where action = 'renewals.run'
  and org_id = 'a0000000-0000-4000-8000-000000000021' and (after ->> 'lapsed')::int = 2$$, 1, 'the run is audited with the counts');
select tests.expect_text($$select status from membership.members where id = (select id from m where key = 'q_grace20')$$,
  'grace', 'other orgs are not touched by org P''s run');

\echo '== 3. Twice on the same day changes nothing'
select count(*) as hist_before from membership.member_status_history \gset
select count(*) as inv_before from membership.invoices \gset
select membership.process_org_renewals('a0000000-0000-4000-8000-000000000021', :'d'::date, 'schedule', null) as p_run2 \gset
select tests.expect_text($$select ('$$ || :'p_run2' || $$'::jsonb ->> 'moved_to_grace') || ' ' || ('$$ || :'p_run2' || $$'::jsonb ->> 'lapsed')$$,
  '0 0', 'the second run moves nobody');
select tests.expect_count($$select count(*) from membership.member_status_history$$, :hist_before, 'no new history rows');
select tests.expect_count($$select count(*) from membership.invoices$$, :inv_before, 'no new invoices');

\echo '== 4. Grace days per org: P 30 -> 15, Q stays 30'
update membership.organizations set settings = settings || '{"grace_days": 15}' where id = 'a0000000-0000-4000-8000-000000000021';
select membership.process_org_renewals('a0000000-0000-4000-8000-000000000021', :'d'::date, 'schedule', null) \g /dev/null
select membership.process_org_renewals('a0000000-0000-4000-8000-000000000022', :'d'::date, 'schedule', null) \g /dev/null
select tests.expect_text($$select string_agg(key || '=' || status, ',' order by key) from membership.members mm join m using (id)
  where key in ('p_grace20', 'p_grace30', 'q_grace20')$$,
  'p_grace20=lapsed,p_grace30=lapsed,q_grace20=grace', 'org P (15 days) lapses its day-20 member; org Q (30 days) does not');
select tests.expect_text($$select reason from job_history where key = 'p_grace20' and to_status = 'lapsed'$$,
  'Grace period ended: renewal not paid within 15 days after the expiry date, ' || to_char(:'d'::date - 20, 'FMDD Mon YYYY'), 'the reason uses the new grace days');
select tests.expect_text($$select status from membership.members where id = (select id from m where key = 'p_due')$$,
  'grace', 'P''s member one day past expiry is still in grace with 15 days');

\echo '== 5. Daily walk (org R, 15 grace days, expiry 2030-06-30)'
do $$
declare
  d date;
begin
  for d in select generate_series(date '2030-06-25', date '2030-07-20', interval '1 day')::date loop
    perform membership.process_org_renewals('a0000000-0000-4000-8000-000000000023', d, 'schedule', null);
    perform membership.process_org_renewals('a0000000-0000-4000-8000-000000000023', d, 'schedule', null); -- twice a day
    insert into pg_temp.m (key, id) select 'walk ' || d || ' ' || mm.status, null
    from membership.members mm where mm.id = 'f0000000-0000-4000-8000-000000000115';
  end loop;
end;
$$;
select tests.expect_count($$select count(*) from m where key = 'walk 2030-06-30 active'$$, 1, 'active on the expiry date');
select tests.expect_count($$select count(*) from m where key = 'walk 2030-07-01 grace'$$, 1, 'grace the day after expiry');
select tests.expect_count($$select count(*) from m where key = 'walk 2030-07-15 grace'$$, 1, 'still grace on the 15th grace day');
select tests.expect_count($$select count(*) from m where key = 'walk 2030-07-16 lapsed'$$, 1, 'lapsed the day after the grace ends');
select tests.expect_text($$select string_agg(from_status || '>' || to_status, ',' order by changed_at, to_status)
  from job_history where key = 'r_walk'$$, 'active>grace,grace>lapsed', 'exactly two history rows over 26 days of double runs');
select tests.expect_count($$select count(*) from membership.renewal_reminders where member_id = (select id from m where key = 'r_walk')$$,
  2, 'the renewal reminders still went out before expiry (30-day was missed: 7 and 0)');
delete from m where key like 'walk %';

\echo '== 6. Zero grace days (org S)'
select membership.process_org_renewals('a0000000-0000-4000-8000-000000000024', :'d'::date, 'schedule', null) \g /dev/null
select tests.expect_text($$select string_agg(from_status || '>' || to_status, ',' order by changed_at, to_status)
  from job_history where key = 's_zero'$$, 'active>grace,grace>lapsed', '0 grace days: lapsed the day after expiry');

\echo '== 7. Paying in grace and after lapsing'
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
select tests.expect_text($$select membership.confirm_payment((select p.id from membership.payments p join membership.invoices i
  on i.id = p.invoice_id where i.invoice_no = 'GTC-INV-1')) ->> 'member_status'$$, 'active', 'confirming a grace member''s renewal: active');
select tests.expect_text($$select membership.confirm_payment((select p.id from membership.payments p join membership.invoices i
  on i.id = p.invoice_id where i.invoice_no = 'GTC-INV-2')) ->> 'member_status'$$, 'active', 'confirming a lapsed member''s renewal: reinstated');
select tests.expect_text($$select membership.confirm_payment((select p.id from membership.payments p join membership.invoices i
  on i.id = p.invoice_id where i.invoice_no = 'GTC-INV-3')) ->> 'member_status'$$, 'active',
  'a lapsed monthly member whose renewal month is already over is reinstated too');
reset role;
select set_config('request.jwt.claim.sub', '', false) \g /dev/null

select tests.expect_text($$select status || ' ' || expires_on from membership.members where id = (select id from m where key = 'p_pay_grace')$$,
  'active ' || (:'d'::date - 2 + interval '1 year' - interval '1 day')::date, 'grace payer: active until the end of the renewal period');
select tests.expect_text($$select status || ' ' || expires_on from membership.members where id = (select id from m where key = 'p_pay_lap')$$,
  'active ' || (:'d'::date - 59 + interval '1 year' - interval '1 day')::date, 'lapsed payer: active with a new expiry date');
select tests.expect_text($$select status || ' ' || expires_on from membership.members where id = (select id from m where key = 'p_pay_lapm')$$,
  'active ' || (:'d'::date + interval '1 month' - interval '1 day')::date, 'lapsed monthly payer: the membership restarts today');
select tests.expect_count($$select count(*) from job_history where key = 'p_pay_grace' and from_status = 'grace' and to_status = 'active'
  and reason like 'Payment confirmed for invoice GTC-INV-1 (renewed during grace period)' and changed_by = 'b0000000-0000-4000-8000-000000000001'$$,
  1, 'the grace -> active change is in the history with the reason and officer');
select tests.expect_count($$select count(*) from job_history where key in ('p_pay_lap', 'p_pay_lapm') and from_status = 'lapsed'
  and to_status = 'active' and reason like 'Payment confirmed for invoice GTC-INV-_ (reinstated after lapse)'$$,
  2, 'the reinstatements are in the history');

-- The grace payer never lapses, even long after their old grace period.
select membership.process_org_renewals('a0000000-0000-4000-8000-000000000021', :'d'::date + 60, 'schedule', null) \g /dev/null
select tests.expect_text($$select status from membership.members where id = (select id from m where key = 'p_pay_grace')$$,
  'active', 'the member who paid in grace is still active 60 days later');
select tests.expect_count($$select count(*) from job_history where key = 'p_pay_grace' and to_status = 'lapsed'$$, 0,
  'and was never lapsed');

\echo '== 8. Manual run by an officer'
update membership.members set status = 'active', expires_on = :'d'::date - 1
where id = (select id from m where key = 'p_today');
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
select tests.expect_text($$select membership.run_org_renewals('a0000000-0000-4000-8000-000000000021') ->> 'moved_to_grace'$$,
  '1', 'the owner''s manual run moves the expired member to grace');
select tests.expect_count($$select count(*) from membership.renewal_runs where org_id = 'a0000000-0000-4000-8000-000000000021'
  and trigger = 'manual' and moved_to_grace = 1$$, 1, 'officers read the counts of their runs');
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000005', false) \g /dev/null
select tests.expect_error($$select membership.run_org_renewals('a0000000-0000-4000-8000-000000000021')$$, '42501',
  'a member cannot run the grace and lapse step');
select tests.expect_error($$select membership.process_org_renewals('a0000000-0000-4000-8000-000000000021', current_date, 'manual', null)$$,
  '42501', 'the internal function is not callable by signed-in users');
reset role;
select set_config('request.jwt.claim.sub', '', false) \g /dev/null
select tests.expect_count($$select count(*) from job_history where key = 'p_today' and to_status = 'grace'
  and changed_by = 'b0000000-0000-4000-8000-000000000001'$$, 1, 'the history records the officer who ran it');

rollback;
