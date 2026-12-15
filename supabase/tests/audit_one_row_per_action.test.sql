-- Checks for issue #92 (migration 20261215183021_audit_one_row_per_payment_action.sql): the
-- MEM-06 functions that write their own audit row (issue_invoice, submit_payment,
-- confirm_payment, reject_payment) leave exactly ONE audit row for the invoice or payment they
-- create or change, not a second trigger row (MEM-02-5 rule: one row per create/edit/delete).
-- Other rows those functions change keep their own single trigger row (the invoice that
-- confirm_payment() marks paid, the member it extends).
-- waive_invoice() and direct writes are checked in audit_log_viewer.test.sql.
--
-- Run on a LOCAL throwaway Postgres 16 only: bash supabase/tests/run.sh audit_one_row_per_action
-- Runs in one transaction and rolls back.
--
-- Seed: org1 (sample-alumni) a..01: owner b..01, treasurer b..02, member b..05 (SAA-00001).
-- Periods are in 2034 so they never collide with seed or other tests' invoices.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned

begin;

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

-- Audit rows for one target, optionally of one action (security definer: RLS does not hide rows).
create function tests.rows(target uuid, act text default null) returns bigint
language sql security definer as $$
  select count(*) from membership.audit_log
  where target_id = target and (act is null or action = act);
$$;

create table tests.ids (key text primary key, id uuid not null);
grant all on schema tests to anon, authenticated, service_role;
grant all on all tables in schema tests to anon, authenticated, service_role;
grant execute on all functions in schema tests to anon, authenticated, service_role;

insert into tests.ids select 'ana', id from membership.members
where org_id = 'a0000000-0000-4000-8000-000000000001' and profile_id = 'b0000000-0000-4000-8000-000000000005';
insert into storage.objects (bucket_id, name)
select 'payment-proofs', 'a0000000-0000-4000-8000-000000000001/' || id || '/audit-one.png'
from tests.ids where key = 'ana';
insert into storage.objects (bucket_id, name)
select 'payment-proofs', 'a0000000-0000-4000-8000-000000000001/' || id || '/audit-two.png'
from tests.ids where key = 'ana';

-- =============================================================================================
\echo '== 1. issue_invoice(): one invoice.issue row, no invoice.create row'
-- =============================================================================================
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
insert into tests.ids select 'inv', (membership.issue_invoice('a0000000-0000-4000-8000-000000000001',
  (select id from tests.ids where key = 'ana'), 50000, date '2034-01-15', date '2034-01-01', date '2034-12-31') ->> 'id')::uuid;
reset role;
select tests.expect_count($$select tests.rows((select id from tests.ids where key = 'inv'))$$, 1,
  'issuing an invoice writes exactly one audit row');
select tests.expect_count($$select tests.rows((select id from tests.ids where key = 'inv'), 'invoice.issue')$$, 1,
  '... and it is the invoice.issue row');

-- =============================================================================================
\echo '== 2. submit_payment(): one payment.submit row, no payment.create row'
-- =============================================================================================
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000005', false) \g /dev/null
insert into tests.ids select 'pay1', (membership.submit_payment((select id from tests.ids where key = 'inv'), 'gcash',
  'AUDITONE001', 'a0000000-0000-4000-8000-000000000001/' || (select id from tests.ids where key = 'ana') || '/audit-one.png') ->> 'id')::uuid;
reset role;
select tests.expect_count($$select tests.rows((select id from tests.ids where key = 'pay1'))$$, 1,
  'submitting a payment writes exactly one audit row');
select tests.expect_count($$select tests.rows((select id from tests.ids where key = 'pay1'), 'payment.submit')$$, 1,
  '... and it is the payment.submit row');

-- =============================================================================================
\echo '== 3. reject_payment(): exactly one more row (payment.reject)'
-- =============================================================================================
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
select membership.reject_payment((select id from tests.ids where key = 'pay1'), 'Blurry proof (sample).') \g /dev/null
reset role;
select tests.expect_count($$select tests.rows((select id from tests.ids where key = 'pay1'))$$, 2,
  'rejecting a payment writes exactly one more row');
select tests.expect_count($$select tests.rows((select id from tests.ids where key = 'pay1'), 'payment.update')$$, 0,
  '... and no second payment.update row');
select tests.expect_count($$select tests.rows((select id from tests.ids where key = 'inv'))$$, 1,
  'the invoice stays open and gets no row');

-- =============================================================================================
\echo '== 4. confirm_payment(): one payment.confirm row; the invoice and member one row each'
-- =============================================================================================
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000005', false) \g /dev/null
insert into tests.ids select 'pay2', (membership.submit_payment((select id from tests.ids where key = 'inv'), 'gcash',
  'AUDITONE002', 'a0000000-0000-4000-8000-000000000001/' || (select id from tests.ids where key = 'ana') || '/audit-two.png') ->> 'id')::uuid;
reset role;
create table tests.counts as
  select tests.rows((select id from tests.ids where key = 'ana')) as member_rows;
grant all on tests.counts to authenticated;

set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
select membership.confirm_payment((select id from tests.ids where key = 'pay2')) \g /dev/null
reset role;
select tests.expect_count($$select tests.rows((select id from tests.ids where key = 'pay2'))$$, 2,
  'submit + confirm = exactly two rows for the payment');
select tests.expect_count($$select tests.rows((select id from tests.ids where key = 'pay2'), 'payment.confirm')$$, 1,
  '... one of them payment.confirm');
select tests.expect_count($$select count(*) from membership.audit_log
  where target_id = (select id from tests.ids where key = 'inv') and action = 'invoice.update'
    and after ->> 'status' = 'paid'$$, 1,
  'the invoice marked paid gets exactly one update row');
select tests.expect_count($$select tests.rows((select id from tests.ids where key = 'ana'))
  - (select member_rows from tests.counts)$$, 1,
  'the member extended by the payment gets exactly one update row');

rollback;
