-- Checks for MEM-07-3 (renewals & reminders: Test): the daily job run twice, one run after the
-- other AND two runs at the same time in real parallel sessions (dblink), plus error isolation
-- (migrations 20261210121535_renewals_core.sql and 20261215031721_renewals_grace_lapse.sql):
--   * two runs on the same day create exactly one renewal invoice, one reminder (renewal_reminders
--     row + outbox email) per member per milestone, one move to grace and one lapse; invoice
--     numbers are used once, without gaps
--   * the same when both runs start at the same time (the per-member row lock serialises them)
--   * one member whose invoice insert fails is recorded in renewal_runs.failure_details (member id
--     and SQLSTATE only, no data) and the job goes on with the other members of the org
--   * one org whose run fails as a whole is counted in failed_organizations, rolled back, and the
--     job goes on with the other orgs
-- Run with: bash supabase/tests/run.sh renewals_concurrency (local throwaway Postgres only).
--
-- Like dues_payments_concurrency.test.sql this file COMMITS its fixtures, because other sessions
-- cannot see uncommitted rows; run.sh creates a fresh database for every file. dblink connects
-- back to the same database as the same superuser over the local socket (no password here).
-- The job runs as service_role, as pg_cron and the /api/jobs/renewals route do.
--
-- Fixture orgs (fake data, anniversary year, 30 grace days): T1 a..31, T2 a..32, T3 a..33 (its
-- whole run fails), T4 a..34 (only used by the parallel runs). Run day: 2045-06-01.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned

create extension if not exists dblink;

create schema tests;
grant usage on schema tests to anon, authenticated, service_role;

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

-- One job run as service_role: the result as text, or 'error <sqlstate>'.
create function tests.run_job(day date) returns text
language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  set local role service_role;
  return membership.run_renewals(day)::text;
exception when others then
  return 'error ' || sqlstate;
end;
$$;
grant execute on all functions in schema tests to service_role;

create function tests.open_sessions(n int) returns void
language plpgsql as $$
begin
  for i in 1..n loop
    perform dblink_connect('c' || i, format('dbname=%s user=%s', current_database(), current_user));
  end loop;
end;
$$;

create function tests.close_sessions() returns void
language plpgsql as $$
declare
  c text;
begin
  foreach c in array coalesce(dblink_get_connections(), '{}') loop
    perform dblink_disconnect(c);
  end loop;
end;
$$;

-- Waits (up to 10 s) until n other sessions are blocked waiting for a lock.
create function tests.wait_for_blocked(n int) returns void
language plpgsql as $$
begin
  for i in 1..200 loop
    if (select count(*) from pg_stat_activity
        where datname = current_database() and pid <> pg_backend_pid() and wait_event_type = 'Lock') >= n then
      return;
    end if;
    perform pg_sleep(0.05);
  end loop;
  raise exception 'FAIL: only some of the % parallel runs reached the lock', n;
end;
$$;

create function tests.collect(n int) returns table (session text, outcome text)
language plpgsql as $$
begin
  for i in 1..n loop
    session := 'c' || i;
    select r.v into outcome from dblink_get_result('c' || i) as r (v text);
    return next;
    perform * from dblink_get_result('c' || i) as r (v text);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Fixtures (committed)
-- ---------------------------------------------------------------------------------------------
\set run_on 2045-06-01

insert into membership.organizations (id, slug, name, settings)
select ('a0000000-0000-4000-8000-0000000000' || n)::uuid, 'race-test-' || n, 'Race Test ' || n,
       '{"membership_year": "anniversary", "grace_days": 30, "directory_enabled": false, "plan": "free"}'
from (values ('31'), ('32'), ('33'), ('34')) o (n);

insert into membership.membership_levels (id, org_id, name, dues_centavos, period)
select ('c0000000-0000-4000-8000-0000000030' || n)::uuid, ('a0000000-0000-4000-8000-0000000000' || n)::uuid,
       'Yearly', 120000, 'year'
from (values ('31'), ('32'), ('33'), ('34')) o (n);

-- key, number, org, expires_on (relative to the run day); everyone starts active.
create table tests.fx (key text primary key, n int, org text, offset_days int);
insert into tests.fx values
  ('t1_d30',    1, '31',  30),  -- renewal invoice + 30-day reminder
  ('t1_d7',     2, '31',   7),  -- renewal invoice + 7-day reminder
  ('t1_d0',     3, '31',   0),  -- renewal invoice + day-0 reminder
  ('t1_grace',  4, '31',  -1),  -- expired yesterday -> grace
  ('t1_lapse',  5, '31', -40),  -- past the 30 grace days -> grace -> lapsed
  ('t1_broken', 6, '31',  10),  -- its invoice insert fails (a trigger below)
  ('t2_d30',    7, '32',  30),
  ('t2_grace',  8, '32',  -1),
  ('t3_d30',    9, '33',  30),  -- org T3's whole run fails
  ('t3_grace', 10, '33',  -1);

create function tests.insert_members(org_filter text) returns void
language sql as $$
  insert into membership.members (id, org_id, email, full_name, member_no, level_id, status, joined_on, expires_on)
  select ('f0000000-0000-4000-8000-0000000004' || lpad(fx.n::text, 2, '0'))::uuid,
         ('a0000000-0000-4000-8000-0000000000' || fx.org)::uuid,
         replace(fx.key, '_', '.') || '.race@example.com', initcap(replace(fx.key, '_', ' ')) || ' Testcase',
         'RTC-' || lpad(fx.n::text, 5, '0'), ('c0000000-0000-4000-8000-0000000030' || fx.org)::uuid,
         'active', date '2044-01-01', date '2045-06-01' + fx.offset_days
  from tests.fx where fx.org = any (string_to_array(org_filter, ','));
$$;

select tests.insert_members('31,32,33');

create view tests.m as
select fx.key, fx.org, ('f0000000-0000-4000-8000-0000000004' || lpad(fx.n::text, 2, '0'))::uuid as id from tests.fx;

-- One member's invoice insert fails (stands in for any unexpected error on one member).
create function tests.fail_for_broken() returns trigger language plpgsql as $$
begin
  if new.member_id = 'f0000000-0000-4000-8000-000000000406' then
    raise exception 'simulated failure with private detail broken.race@example.com' using errcode = 'XX999';
  end if;
  return new;
end;
$$;
create trigger tests_fail_for_broken before insert on membership.invoices
  for each row execute function tests.fail_for_broken();

-- Org T3's run fails as a whole (when its run is recorded, after its members were processed).
create function tests.fail_for_org_t3() returns trigger language plpgsql as $$
begin
  if new.org_id = 'a0000000-0000-4000-8000-000000000033' then
    raise exception 'simulated org failure' using errcode = 'XX998';
  end if;
  return new;
end;
$$;
create trigger tests_fail_for_org_t3 before insert on membership.renewal_runs
  for each row execute function tests.fail_for_org_t3();

-- Per member: invoices, reminders, reminder emails, status history rows written by the job.
create view tests.per_member as
select m.key, m.org,
  (select count(*) from membership.invoices i where i.member_id = m.id and i.period_start > date '2044-01-01') as invoices,
  (select count(*) from membership.renewal_reminders r where r.member_id = m.id) as reminders,
  (select count(*) from membership.outbox o
     where o.template = 'renewal.reminder' and o.payload ->> 'member_no' = (select mm.member_no from membership.members mm where mm.id = m.id)) as emails,
  (select count(*) from membership.member_status_history h where h.member_id = m.id and h.to_status = 'grace') as to_grace,
  (select count(*) from membership.member_status_history h where h.member_id = m.id and h.to_status = 'lapsed') as to_lapsed,
  (select status from membership.members mm where mm.id = m.id) as status
from tests.m m;

-- =============================================================================================
\echo '== 1. Two runs on the same day, one after the other'
-- =============================================================================================
create table tests.run1 as select tests.run_job(:'run_on') as result;
create table tests.counter_after_run1 as
select org_id, value from membership.org_counters where name = 'invoice_no' and org_id::text like 'a0000000-0000-4000-8000-00000000003%';
create table tests.run2 as select tests.run_job(:'run_on') as result;

select tests.expect_text($$select result::jsonb ->> 'run_on' from tests.run1$$, '2045-06-01',
  'the first run finishes although one member and one org fail inside it');
select tests.expect_text($$select concat_ws('|', r ->> 'invoices_created', r ->> 'reminders_queued', r ->> 'moved_to_grace',
  r ->> 'lapsed', r ->> 'failures', r ->> 'failed_organizations') from (select result::jsonb as r from tests.run2) x$$,
  '0|0|0|0|1|1', 'the second run creates, queues and moves nothing (the broken member and org T3 fail again)');

select tests.expect_text($$select string_agg(key || '=' || invoices || '/' || reminders || '/' || emails, ' ' order by key)
  from tests.per_member where org in ('31', '32')$$,
  't1_broken=0/0/0 t1_d0=1/1/1 t1_d30=1/1/1 t1_d7=1/1/1 t1_grace=0/0/0 t1_lapse=0/0/0 t2_d30=1/1/1 t2_grace=0/0/0',
  'exactly one invoice, one reminder and one email per due member (invoices/reminders/emails)');
select tests.expect_text($$select string_agg(key || '=' || milestone, ' ' order by key)
  from tests.m join membership.renewal_reminders r on r.member_id = m.id$$,
  't1_d0=0 t1_d30=30 t1_d7=7 t2_d30=30', 'each reminder is for the right milestone');
select tests.expect_text($$select string_agg(key || '=' || status || ':' || to_grace || '/' || to_lapsed, ' ' order by key)
  from tests.per_member where key in ('t1_grace', 't1_lapse', 't2_grace')$$,
  't1_grace=grace:1/0 t1_lapse=lapsed:1/1 t2_grace=grace:1/0', 'one move to grace and one lapse, not two');
select tests.expect_count($$select count(*) from membership.invoices i join tests.m on m.id = i.member_id
  where m.org = '31' and i.invoice_no !~ '^INV-0000[1-3]$'$$, 0, 'T1 invoice numbers are INV-00001..00003, no gap from the failed member');
select tests.expect_count($$select count(*) from membership.org_counters c join tests.counter_after_run1 b using (org_id)
  where c.name = 'invoice_no' and c.value <> b.value$$, 0, 'the second run used no invoice number');

\echo '== 2. One member''s error is recorded and the other members and orgs still run'
select tests.expect_text($$select concat_ws('|', invoices_created, reminders_queued, moved_to_grace, lapsed, failures)
  from membership.renewal_runs where org_id = 'a0000000-0000-4000-8000-000000000031' order by created_at limit 1$$,
  '3|3|2|1|1', 'T1''s first run: 3 invoices, 3 reminders, 2 to grace, 1 lapsed, 1 failure');
select tests.expect_text($$select failure_details::text from membership.renewal_runs
  where org_id = 'a0000000-0000-4000-8000-000000000031' order by created_at limit 1$$,
  '[{"code": "XX999", "member_id": "f0000000-0000-4000-8000-000000000406"}]',
  'the failure is logged with the member id and the error code only');
select tests.expect_count($$select count(*) from membership.renewal_runs where failure_details::text like '%example.com%'
  or failure_details::text like '%simulated%'$$, 0, 'no error message, email or other data in failure_details');
select tests.expect_count($$select count(*) from membership.audit_log where action = 'renewals.run'
  and target_table = 'renewal_runs' and org_id = 'a0000000-0000-4000-8000-000000000031' and (after ->> 'failures')::int = 1$$, 2,
  'each run with a failed member is in the audit log (counts only)');
select tests.expect_text($$select concat_ws('|', invoices_created, reminders_queued, moved_to_grace, failures)
  from membership.renewal_runs where org_id = 'a0000000-0000-4000-8000-000000000032' order by created_at limit 1$$,
  '1|1|1|0', 'org T2 (after T1) ran normally in the same job');
select tests.expect_count($$select (r ->> 'failed_organizations')::int from (select result::jsonb as r from tests.run1) x$$, 1,
  'org T3''s failure is counted in the job result');
select tests.expect_text($$select string_agg(key || '=' || status || ':' || invoices || '/' || reminders, ' ' order by key)
  from tests.per_member where org = '33'$$, 't3_d30=active:0/0 t3_grace=active:0/0',
  'org T3''s run is rolled back as a whole (nothing half-done)');
select tests.expect_count($$select count(*) from membership.renewal_runs where org_id = 'a0000000-0000-4000-8000-000000000034'$$, 2,
  'org T4 (after T3 in id order) still ran in both jobs');

-- =============================================================================================
\echo '== 3. Two runs at the same time'
-- =============================================================================================
drop trigger tests_fail_for_org_t3 on membership.renewal_runs;
drop trigger tests_fail_for_broken on membership.invoices;
insert into tests.fx values
  ('t4_d30',   11, '34', 30),
  ('t4_d7',    12, '34',  7),
  ('t4_d0',    13, '34',  0),
  ('t4_grace', 14, '34', -1),
  ('t4_lapse', 15, '34', -45);
select tests.insert_members('34');

create table tests.before_race as
select (select coalesce(sum(invoices), 0) from tests.per_member) as invoices,
       (select count(*) from membership.outbox where template = 'renewal.reminder') as emails,
       (select count(*) from membership.member_status_history where from_status is not null) as history;

select tests.open_sessions(2) \g /dev/null
begin;
-- Hold the first T4 member's row: both runs queue behind it (the second also behind the first's
-- own row locks), then race when it is released.
select 1 from membership.members where id = 'f0000000-0000-4000-8000-000000000415' for update \g /dev/null
select dblink_send_query('c' || i, format('select tests.run_job(%L)', :'run_on')) from generate_series(1, 2) as i \g /dev/null
select tests.wait_for_blocked(2) \g /dev/null
commit;
create table tests.race as select * from tests.collect(2);
select tests.close_sessions() \g /dev/null

select tests.expect_count($$select count(*) from tests.race where outcome like '{%'$$, 2, 'both parallel runs finish without an error');
select tests.expect_count($$select sum((outcome::jsonb ->> 'failures')::int + (outcome::jsonb ->> 'failed_organizations')::int)
  from tests.race$$, 0, 'no member or org failed in either run (no deadlock, no unique violation)');
select tests.expect_count($$select sum((outcome::jsonb ->> 'invoices_created')::int) from tests.race$$, 5,
  'together they created 5 invoices, once each: T4''s 3 due members plus the retried T1 broken member and T3 member');
select tests.expect_count($$select sum((outcome::jsonb ->> 'reminders_queued')::int) from tests.race$$, 5,
  'together they queued 5 reminders, once each');
select tests.expect_text($$select string_agg(key || '=' || invoices || '/' || reminders || '/' || emails, ' ' order by key)
  from tests.per_member where org in ('33', '34') or key = 't1_broken'$$,
  't1_broken=1/1/1 t3_d30=1/1/1 t3_grace=0/0/0 t4_d0=1/1/1 t4_d30=1/1/1 t4_d7=1/1/1 t4_grace=0/0/0 t4_lapse=0/0/0',
  'one invoice, one reminder and one email per due member after the race');
select tests.expect_text($$select string_agg(key || '=' || status || ':' || to_grace || '/' || to_lapsed, ' ' order by key)
  from tests.per_member where key in ('t3_grace', 't4_grace', 't4_lapse')$$,
  't3_grace=grace:1/0 t4_grace=grace:1/0 t4_lapse=lapsed:1/1', 'one move to grace and one lapse per member after the race');
select tests.expect_count($$select count(*) from (select member_id, expires_on, milestone from membership.renewal_reminders
  group by 1, 2, 3 having count(*) > 1) d$$, 0, 'no duplicate reminder anywhere');
select tests.expect_count($$select count(*) from (select member_id, period_start from membership.invoices
  where status in ('open', 'paid') group by 1, 2 having count(*) > 1) d$$, 0, 'no duplicate live invoice anywhere');
select tests.expect_count($$select count(*) from membership.outbox o where o.template = 'renewal.reminder'$$
  || $$ and not exists (select 1 from membership.renewal_reminders r where r.outbox_id = o.id)$$, 0,
  'every reminder email belongs to exactly one recorded reminder');
select tests.expect_text($$select string_agg(invoice_no, ',' order by invoice_no) from membership.invoices i
  join tests.m on m.id = i.member_id where m.org = '34'$$, 'INV-00001,INV-00002,INV-00003',
  'T4 invoice numbers are used once each, without gaps');
select tests.expect_text($$select string_agg(milestone::text, ',' order by milestone desc) from membership.renewal_reminders r
  join tests.m on m.id = r.member_id where m.org = '34'$$, '30,7,0', 'T4 reminders: one per milestone');
