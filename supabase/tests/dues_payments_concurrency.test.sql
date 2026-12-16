-- Checks for MEM-06-3 (dues & payments: Test): payment calls running AT THE SAME TIME, in real
-- parallel database sessions opened with dblink (migrations 20261211010808 and 20261211012805).
--   * the treasurer and the owner confirming ONE payment at the same time (double-click, two
--     tabs, two officers) give one success and one payment_not_pending: one receipt, one receipt
--     number, one email, one audit row, and the membership extended once
--   * two members submitting the same reference number at the same time, one as GCash and one as
--     a bank transfer, give one pending payment; the other is refused with reference_used (the
--     per-org reference index added in 20261211012805)
-- Run with: bash supabase/tests/run.sh dues_payments_concurrency (local throwaway Postgres only).
--
-- Like applications_concurrency.test.sql this file COMMITS its fixtures, because other sessions
-- cannot see uncommitted rows; run.sh creates a fresh database for every file. dblink connects
-- back to the same database as the same superuser over the default local socket (no password in
-- this file). To make the calls really overlap, the main session holds the row locks the calls
-- need, waits until all of them are blocked, then releases the locks so they race.
--
-- Org A = sample-alumni (a..01, calendar year): owner b..01, treasurer b..02, member Ana b..05.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned

create extension if not exists dblink;

create schema tests;
grant usage on schema tests to anon, authenticated;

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

-- Runs in the parallel sessions: one call as the given user, returning 'ok' or 'sqlstate hint'.
create function tests.try_as(actor uuid, stmt text) returns text
language plpgsql as $$
declare
  v_hint text;
begin
  perform set_config('request.jwt.claim.sub', actor::text, true);
  set local role authenticated;
  execute stmt;
  return 'ok';
exception when others then
  get stacked diagnostics v_hint = pg_exception_hint;
  return sqlstate || ' ' || coalesce(v_hint, '');
end;
$$;
grant execute on all functions in schema tests to authenticated;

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
  raise exception 'FAIL: only some of the % parallel calls reached the lock', n;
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
\set org_a a0000000-0000-4000-8000-000000000001
\set treasurer_a b0000000-0000-4000-8000-000000000002
\set owner_a b0000000-0000-4000-8000-000000000001
\set ana_user b0000000-0000-4000-8000-000000000005
\set carla_user b0000000-0000-4000-8000-000000000007

create table tests.ids (key text primary key, id uuid);
grant select, insert on tests.ids to authenticated;

insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values (:'carla_user', 'authenticated', 'authenticated', 'carla.race@example.com', '{}', '{"full_name": "Carla Race"}', now(), now());

select id as ana from membership.members where org_id = :'org_a' and profile_id = :'ana_user' \gset
select id as carla from membership.members
where org_id = :'org_a' and status = 'active' and profile_id is null order by member_no limit 1 \gset
update membership.members set profile_id = :'carla_user' where id = :'carla';

insert into storage.objects (bucket_id, name, metadata) values
  ('payment-proofs', :'org_a' || '/' || :'ana' || '/race-ana.png', '{"mimetype": "image/png", "size": 1000}'),
  ('payment-proofs', :'org_a' || '/' || :'carla' || '/race-carla.png', '{"mimetype": "image/png", "size": 1000}');

begin;
set local role authenticated;
select set_config('request.jwt.claim.sub', :'treasurer_a', true) \g /dev/null
insert into tests.ids select 'inv_confirm', (membership.issue_invoice(:'org_a', :'ana', 50000, current_date + 14,
  date '2060-01-01', date '2060-12-31') ->> 'id')::uuid;
insert into tests.ids select 'inv_ref_ana', (membership.issue_invoice(:'org_a', :'ana', 50000, current_date + 14,
  date '2061-01-01', date '2061-12-31') ->> 'id')::uuid;
insert into tests.ids select 'inv_ref_carla', (membership.issue_invoice(:'org_a', :'carla', 50000, current_date + 14,
  date '2061-01-01', date '2061-12-31') ->> 'id')::uuid;
select set_config('request.jwt.claim.sub', :'ana_user', true) \g /dev/null
insert into tests.ids select 'pay_confirm', (membership.submit_payment((select id from tests.ids where key = 'inv_confirm'),
  'gcash', 'GC-RACE-CONFIRM', :'org_a' || '/' || :'ana' || '/race-ana.png') ->> 'id')::uuid;
commit;

create table tests.before as
select (select value from membership.org_counters where org_id = :'org_a' and name = 'receipt_no') as receipt_no,
       (select expires_on from membership.members where id = :'ana') as ana_expires,
       (select count(*) from membership.member_status_history where member_id = :'ana') as ana_history;

select tests.open_sessions(2) \g /dev/null

\echo '== 1. One payment confirmed twice at the same time'
begin;
-- confirm_payment() locks the invoice first: both calls queue behind this lock.
select 1 from membership.invoices where id = (select id from tests.ids where key = 'inv_confirm') for update \g /dev/null
select dblink_send_query('c' || i, format('select tests.try_as(%L, %L)',
         case i when 1 then :'treasurer_a' else :'owner_a' end,
         format('select membership.confirm_payment(%L)', (select id from tests.ids where key = 'pay_confirm'))))
  from generate_series(1, 2) as i \g /dev/null
select tests.wait_for_blocked(2) \g /dev/null
commit;
create table tests.round1 as select * from tests.collect(2);

select tests.expect_count($$select count(*) from tests.round1 where outcome = 'ok'$$, 1, 'exactly one of the two confirms succeeds');
select tests.expect_count($$select count(*) from tests.round1 where outcome = '55000 payment_not_pending'$$, 1,
  'the other is told the payment was already reviewed');
select tests.expect_count($$select count(*) from membership.receipts
  where payment_id = (select id from tests.ids where key = 'pay_confirm')$$, 1, 'one receipt');
select tests.expect_count($$select o.value - b.receipt_no from membership.org_counters o, tests.before b
  where o.org_id = 'a0000000-0000-4000-8000-000000000001' and o.name = 'receipt_no'$$, 1, 'one receipt number used');
select tests.expect_count($$select count(*) from membership.outbox where template = 'payment.confirmed'
  and payload ->> 'invoice_no' = (select invoice_no from membership.invoices where id = (select id from tests.ids where key = 'inv_confirm'))$$,
  1, 'one confirmation email');
select tests.expect_count($$select count(*) from membership.audit_log where action = 'payment.confirm'
  and target_id = (select id from tests.ids where key = 'pay_confirm')$$, 1, 'one audit row');
select tests.expect_count(format($$select count(*) from membership.members where id = %L and expires_on = date '2060-12-31'$$, :'ana'),
  1, 'the membership is extended once, to the period end');
select tests.expect_count(format($$select count(*) - b.ana_history from membership.member_status_history, tests.before b
  where member_id = %L group by b.ana_history$$, :'ana'), 0, 'no duplicate status history');

\echo '== 2. The same reference number sent by two members at the same time (GCash and bank)'
begin;
-- submit_payment() locks each member's invoice: both calls queue behind these locks.
select 1 from membership.invoices where id in (select id from tests.ids where key in ('inv_ref_ana', 'inv_ref_carla'))
  for update \g /dev/null
select dblink_send_query('c1', format('select tests.try_as(%L, %L)', :'ana_user',
  format('select membership.submit_payment(%L, ''gcash'', ''RACE-REF-0001'', %L)',
    (select id from tests.ids where key = 'inv_ref_ana'), :'org_a' || '/' || :'ana' || '/race-ana.png'))) \g /dev/null
select dblink_send_query('c2', format('select tests.try_as(%L, %L)', :'carla_user',
  format('select membership.submit_payment(%L, ''bank'', ''RACE-REF-0001'', %L)',
    (select id from tests.ids where key = 'inv_ref_carla'), :'org_a' || '/' || :'carla' || '/race-carla.png'))) \g /dev/null
select tests.wait_for_blocked(2) \g /dev/null
commit;
create table tests.round2 as select * from tests.collect(2);

select tests.expect_count($$select count(*) from tests.round2 where outcome = 'ok'$$, 1, 'exactly one of the two submissions succeeds');
select tests.expect_count($$select count(*) from tests.round2 where outcome = '23505 reference_used'$$, 1,
  'the other is refused as a reused reference number');
select tests.expect_count($$select count(*) from membership.payments where reference_no = 'RACE-REF-0001'$$, 1,
  'one payment carries the reference number');

select tests.close_sessions() \g /dev/null
