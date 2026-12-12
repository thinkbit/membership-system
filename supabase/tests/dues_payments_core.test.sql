-- Checks for MEM-06-1 (dues & payments: Core), migration 20261211005621_dues_payments_core.sql:
--   * issue_invoice(): owners, admins and treasurers issue an open invoice; its number comes
--     from the org's invoice_no counter in sequence (INV-00001 style); 125050 centavos is
--     stored as is; members, other orgs' officers and anon cannot issue
--   * one live invoice per member per period: a second open/paid invoice for the same member and
--     period_start is refused (23505, hint duplicate_period) and uses no number; a voided one
--     can be re-issued
--   * input checks: amount > 0, period end >= start, unknown / archived members refused
--   * submit_payment(): a member submits a pending gcash/bank payment for their own open
--     invoice with a reference number and an uploaded proof; amount = invoice amount; the
--     invoice stays open; one pending payment per invoice; reference numbers are not reused;
--     proofs must be the member's own uploaded file; other people's and closed invoices refused
--   * members cannot insert payments directly any more; members see only their own invoices
-- Run with: bash supabase/tests/run.sh dues_payments_core (local throwaway Postgres only).
-- Runs in one transaction and rolls back.
--
-- Seed actors: Org A (a..01) owner b..01, treasurer b..02, member b..05 (SAA-00001);
-- Org B (a..02) owner b..03, admin b..04, member b..06 (SCC-00001). Periods are in 2031 so
-- the seed invoices never collide.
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

-- Like expect_error, but also checks the HINT (the app maps hints to messages).
create function tests.expect_hint(stmt text, code text, hint text, label text) returns text
language plpgsql as $$
declare
  v_hint text;
begin
  begin
    execute stmt;
  exception when others then
    get stacked diagnostics v_hint = pg_exception_hint;
    if sqlstate = code and v_hint is not distinct from hint then
      return 'PASS: ' || label || ' (' || sqlstate || ' ' || v_hint || ')';
    end if;
    raise exception 'FAIL: % -> unexpected error % hint % %', label, sqlstate, v_hint, sqlerrm;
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
-- Fixtures (as the superuser)
-- ---------------------------------------------------------------------------------------------
select id as ana from membership.members
where org_id = 'a0000000-0000-4000-8000-000000000001' and profile_id = 'b0000000-0000-4000-8000-000000000005' \gset
select id as ben from membership.members
where org_id = 'a0000000-0000-4000-8000-000000000002' and profile_id = 'b0000000-0000-4000-8000-000000000006' \gset
select id as archived_a from membership.members
where org_id = 'a0000000-0000-4000-8000-000000000001' and status = 'archived' limit 1 \gset
select value as counter_a from membership.org_counters
where org_id = 'a0000000-0000-4000-8000-000000000001' and name = 'invoice_no' \gset

create table tests.ids (key text primary key, id uuid);
grant select, insert on tests.ids to authenticated;

\echo '== 1. Issuing invoices'
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
insert into tests.ids select 'inv1', (membership.issue_invoice(
  'a0000000-0000-4000-8000-000000000001', :'ana', 125050, date '2031-01-15', date '2031-01-01', date '2031-12-31') ->> 'id')::uuid;
select tests.expect_text($$select invoice_no from membership.invoices where id = (select id from tests.ids where key = 'inv1')$$,
  'INV-' || lpad((:counter_a + 1)::text, 5, '0'), 'a treasurer issues an invoice numbered from the org counter');
select tests.expect_text($$select amount_centavos::text || ' ' || status from membership.invoices where id = (select id from tests.ids where key = 'inv1')$$,
  '125050 open', '₱1,250.50 is stored as 125050 centavos, status open');

select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
insert into tests.ids select 'inv2', (membership.issue_invoice(
  'a0000000-0000-4000-8000-000000000001', :'ana', 50000, date '2032-01-15', date '2032-01-01', null) ->> 'id')::uuid;
select tests.expect_text($$select invoice_no from membership.invoices where id = (select id from tests.ids where key = 'inv2')$$,
  'INV-' || lpad((:counter_a + 2)::text, 5, '0'), 'the owner issues the next number in sequence');

\echo '== 2. One live invoice per member per period'
select tests.expect_hint($$select membership.issue_invoice('a0000000-0000-4000-8000-000000000001',
  (select member_id from membership.invoices where id = (select id from tests.ids where key = 'inv1')),
  99900, date '2031-02-01', date '2031-01-01', null)$$,
  '23505', 'duplicate_period', 'a second invoice for the same member and period is refused');
reset role;
select tests.expect_count($$select value from membership.org_counters
  where org_id = 'a0000000-0000-4000-8000-000000000001' and name = 'invoice_no'$$,
  :counter_a + 2, 'the refused invoice used no number');
update membership.invoices set status = 'void' where id = (select id from tests.ids where key = 'inv2');
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
select tests.expect_count($$select count(*) from (select membership.issue_invoice('a0000000-0000-4000-8000-000000000001',
  (select member_id from membership.invoices where id = (select id from tests.ids where key = 'inv1')),
  50000, date '2032-01-15', date '2032-01-01', null)) x$$, 1, 'a voided invoice''s period can be invoiced again');

\echo '== 3. Input checks'
select tests.expect_hint($$select membership.issue_invoice('a0000000-0000-4000-8000-000000000001', '$$ || :'ana' || $$',
  0, date '2033-01-15', date '2033-01-01', null)$$, '22023', 'invalid_amount', 'a zero amount is refused');
select tests.expect_hint($$select membership.issue_invoice('a0000000-0000-4000-8000-000000000001', '$$ || :'ana' || $$',
  100, date '2033-01-15', date '2033-01-01', date '2032-12-31')$$, '22023', 'invalid_period', 'a period ending before it starts is refused');
select tests.expect_hint($$select membership.issue_invoice('a0000000-0000-4000-8000-000000000001', '$$ || :'archived_a' || $$',
  100, date '2033-01-15', date '2033-01-01', null)$$, '22023', 'member_not_billable', 'an archived member cannot be invoiced');
select tests.expect_hint($$select membership.issue_invoice('a0000000-0000-4000-8000-000000000001', '$$ || :'ben' || $$',
  100, date '2033-01-15', date '2033-01-01', null)$$, 'P0002', 'member_not_found', 'a member of another org cannot be invoiced');

\echo '== 4. Who may issue'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000005', false) \g /dev/null
select tests.expect_error($$select membership.issue_invoice('a0000000-0000-4000-8000-000000000001', '$$ || :'ana' || $$',
  100, date '2033-01-15', date '2033-01-01', null)$$, '42501', 'a member cannot issue invoices');
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000004', false) \g /dev/null
select tests.expect_error($$select membership.issue_invoice('a0000000-0000-4000-8000-000000000001', '$$ || :'ana' || $$',
  100, date '2033-01-15', date '2033-01-01', null)$$, '42501', 'another org''s admin cannot issue invoices');
select tests.expect_count($$select count(*) from (select membership.issue_invoice('a0000000-0000-4000-8000-000000000002',
  '$$ || :'ben' || $$', 30000, date '2031-01-15', date '2031-01-01', null)) x$$, 1, 'an admin issues an invoice in their own org');
reset role;
set role anon;
select set_config('request.jwt.claim.sub', '', false) \g /dev/null
select tests.expect_error($$select membership.issue_invoice('a0000000-0000-4000-8000-000000000001', '$$ || :'ana' || $$',
  100, date '2033-01-15', date '2033-01-01', null)$$, '42501', 'anon cannot issue invoices');
reset role;

\echo '== 5. Members see only their own invoices'
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000005', false) \g /dev/null
select tests.expect_count($$select count(*) from membership.invoices where member_id <> '$$ || :'ana' || $$'$$,
  0, 'a member sees no one else''s invoices');
select tests.expect_count($$select count(*) from membership.invoices where id = (select id from tests.ids where key = 'inv1')$$,
  1, 'a member sees their own new invoice');

\echo '== 6. Submitting a payment proof'
insert into storage.objects (bucket_id, name)
values ('payment-proofs', 'a0000000-0000-4000-8000-000000000001/' || :'ana' || '/gcash-1.png');
select tests.expect_error($$insert into membership.payments (org_id, invoice_id, amount_centavos, method, reference_no, status)
  values ('a0000000-0000-4000-8000-000000000001', (select id from tests.ids where key = 'inv1'), 1, 'gcash', 'DIRECT1', 'pending')$$,
  '42501', 'a member cannot insert a payment directly (amount would be client input)');
select tests.expect_hint($$select membership.submit_payment((select id from tests.ids where key = 'inv1'), 'cash', '1234567890123',
  'a0000000-0000-4000-8000-000000000001/$$ || :'ana' || $$/gcash-1.png')$$, '22023', 'invalid_method', 'cash cannot be submitted by a member');
select tests.expect_hint($$select membership.submit_payment((select id from tests.ids where key = 'inv1'), 'gcash', 'ab!',
  'a0000000-0000-4000-8000-000000000001/$$ || :'ana' || $$/gcash-1.png')$$, '22023', 'invalid_reference', 'a malformed reference number is refused');
select tests.expect_hint($$select membership.submit_payment((select id from tests.ids where key = 'inv1'), 'gcash', '1234567890123',
  'a0000000-0000-4000-8000-000000000001/$$ || :'ana' || $$/missing.png')$$, '22023', 'invalid_proof', 'a proof that was never uploaded is refused');
select tests.expect_hint($$select membership.submit_payment((select id from tests.ids where key = 'inv1'), 'gcash', '1234567890123',
  'a0000000-0000-4000-8000-000000000002/$$ || :'ben' || $$/x.png')$$, '22023', 'invalid_proof', 'someone else''s proof path is refused');

insert into tests.ids select 'pay1', (membership.submit_payment((select id from tests.ids where key = 'inv1'), 'gcash',
  ' 1234 5678 90123 ', 'a0000000-0000-4000-8000-000000000001/' || :'ana' || '/gcash-1.png') ->> 'id')::uuid;
select tests.expect_text($$select status || ' ' || method || ' ' || reference_no || ' ' || amount_centavos from membership.payments
  where id = (select id from tests.ids where key = 'pay1')$$,
  'pending gcash 1234567890123 125050', 'a pending payment is recorded with the normalised reference and the invoice amount');
select tests.expect_text($$select status from membership.invoices where id = (select id from tests.ids where key = 'inv1')$$,
  'open', 'the invoice stays open');
select tests.expect_hint($$select membership.submit_payment((select id from tests.ids where key = 'inv1'), 'bank', 'BANK-REF-1',
  'a0000000-0000-4000-8000-000000000001/$$ || :'ana' || $$/gcash-1.png')$$, '55000', 'payment_pending', 'a second proof while one is pending is refused');

reset role;
-- A second open invoice for Ana (seed reference numbers are SAMPLE-..., never 1234567890123).
insert into tests.ids select 'inv3', id from membership.invoices
where member_id = :'ana' and period_start = date '2032-01-01' and status = 'open';
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000005', false) \g /dev/null
select tests.expect_hint($$select membership.submit_payment((select id from tests.ids where key = 'inv3'), 'gcash', '1234567890123',
  'a0000000-0000-4000-8000-000000000001/$$ || :'ana' || $$/gcash-1.png')$$, '23505', 'reference_used', 'a reference number already used is refused');
select tests.expect_count($$select count(*) from (select membership.submit_payment((select id from tests.ids where key = 'inv3'), 'bank',
  'BDO-778899', 'a0000000-0000-4000-8000-000000000001/$$ || :'ana' || $$/gcash-1.png')) x$$, 1, 'a bank transfer proof is accepted');

select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000006', false) \g /dev/null
select tests.expect_hint($$select membership.submit_payment((select id from tests.ids where key = 'inv1'), 'gcash', '9999999999999',
  'a0000000-0000-4000-8000-000000000001/$$ || :'ana' || $$/gcash-1.png')$$, 'P0002', 'invoice_not_found', 'another member''s invoice is not found');
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
select tests.expect_hint($$select membership.submit_payment((select id from tests.ids where key = 'inv1'), 'gcash', '9999999999999',
  'a0000000-0000-4000-8000-000000000001/$$ || :'ana' || $$/gcash-1.png')$$, 'P0002', 'invoice_not_found', 'an officer cannot submit for a member');
reset role;

update membership.payments set status = 'rejected', confirmed_at = now()
where id = (select id from tests.ids where key = 'pay1');
update membership.invoices set status = 'paid' where id = (select id from tests.ids where key = 'inv3');
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000005', false) \g /dev/null
select tests.expect_count($$select count(*) from (select membership.submit_payment((select id from tests.ids where key = 'inv1'), 'gcash',
  '1234567890123', 'a0000000-0000-4000-8000-000000000001/$$ || :'ana' || $$/gcash-1.png')) x$$, 1,
  'after a rejection the member can submit again (even with the same reference)');
select tests.expect_hint($$select membership.submit_payment((select id from tests.ids where key = 'inv3'), 'gcash', '5555555555555',
  'a0000000-0000-4000-8000-000000000001/$$ || :'ana' || $$/gcash-1.png')$$, '55000', 'invoice_not_open', 'a paid invoice takes no new payment');
reset role;

\echo '== 7. Audit log'
select tests.expect_count($$select count(*) from membership.audit_log where action = 'invoice.issue'
  and target_id = (select id from tests.ids where key = 'inv1') and actor_id = 'b0000000-0000-4000-8000-000000000002'$$,
  1, 'issuing is audited with the officer as actor');
select tests.expect_count($$select count(*) from membership.audit_log where action = 'payment.submit'
  and target_id = (select id from tests.ids where key = 'pay1') and actor_id = 'b0000000-0000-4000-8000-000000000005'$$,
  1, 'submitting is audited with the member as actor');

rollback;
