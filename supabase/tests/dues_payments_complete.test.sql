-- Checks for MEM-06-2 (dues & payments: Complete), migration 20261211010808_dues_payments_complete.sql:
--   * confirm_payment(): owner/admin/treasurer confirms a pending payment; the payment records who
--     confirmed and when; the invoice becomes paid; the member is extended by the invoice period
--     (active), activated (lapsed, pending_payment; a member number is given when missing); one
--     receipt per payment with the org's next receipt number (OR-00021 style); a queued
--     payment.confirmed email to the member's own address; an audit row; a second confirm refused
--   * reject_payment(): reason required; payment rejected with the reason and reviewer; the
--     invoice stays open and the member can send a new proof
--   * waive_invoice(): reason required; refused while a proof waits and for a paid invoice; the
--     invoice shows waived with the reason; the member is extended; audited
--   * access: members, another org's admin, platform admins and anon cannot confirm, reject or
--     waive; officers cannot mark payments, receipts or invoices paid/waived directly (but can
--     still void an open invoice and record a pending payment); members read only their receipts
--   * membership_after_payment(): the pure rule on its own
-- Run with: bash supabase/tests/run.sh dues_payments_complete (local throwaway Postgres only).
-- Runs in one transaction and rolls back. Dates are relative to current_date.
--
-- Seed actors: Org A (a..01, calendar membership year) owner b..01, treasurer b..02, member b..05
-- (active, SAA-00001); Org B (a..02) owner b..03, admin b..04, member b..06.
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
\set org_a a0000000-0000-4000-8000-000000000001
select id as ana, expires_on as ana_expires, email as ana_email from membership.members
where org_id = :'org_a' and profile_id = 'b0000000-0000-4000-8000-000000000005' \gset
-- A lapsed member on a level that expires (MEM-06-3: lifetime members never get an expiry).
select m.id as lapsed from membership.members m join membership.membership_levels l on l.org_id = m.org_id and l.id = m.level_id
where m.org_id = :'org_a' and m.status = 'lapsed' and l.period <> 'lifetime' order by m.member_no limit 1 \gset
select value as receipts_a from membership.org_counters where org_id = :'org_a' and name = 'receipt_no' \gset
select value as members_a from membership.org_counters where org_id = :'org_a' and name = 'member_no' \gset

-- A pending_payment member without a member number (e.g. added by hand), no join date yet.
insert into membership.members (org_id, email, full_name, level_id, status)
values (:'org_a', 'pending.fixture@example.com', 'Pending Fixture', 'c0000000-0000-4000-8000-000000000011', 'pending_payment')
returning id as newbie \gset

create table tests.ids (key text primary key, id uuid);
grant select, insert on tests.ids to authenticated;

-- Ana's proof file, as Ana.
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000005', false) \g /dev/null
insert into storage.objects (bucket_id, name) values ('payment-proofs', :'org_a' || '/' || :'ana' || '/proof-1.png');

-- Treasurer issues: Ana's renewal (next period after her expiry), the lapsed member's and the
-- newbie's invoices (the newbie's without a period end: one level period, 31 Dec for this org).
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
insert into tests.ids select 'inv_ana', (membership.issue_invoice(:'org_a', :'ana', 50000,
  current_date + 14, :'ana_expires'::date + 1, :'ana_expires'::date + 365) ->> 'id')::uuid;
insert into tests.ids select 'inv_lapsed', (membership.issue_invoice(:'org_a', :'lapsed', 50000,
  current_date + 14, current_date, current_date + 364) ->> 'id')::uuid;
insert into tests.ids select 'inv_new', (membership.issue_invoice(:'org_a', :'newbie', 50000,
  current_date + 14, current_date, null) ->> 'id')::uuid;
insert into tests.ids select 'inv_ana2', (membership.issue_invoice(:'org_a', :'ana', 20000,
  current_date + 14, date '2040-01-01', date '2040-12-31') ->> 'id')::uuid;
insert into tests.ids select 'inv_waive', (membership.issue_invoice(:'org_a', :'lapsed', 50000,
  current_date + 14, date '2041-01-01', date '2041-12-31') ->> 'id')::uuid;
insert into tests.ids select 'inv_void', (membership.issue_invoice(:'org_a', :'lapsed', 100,
  current_date, date '2042-01-01', null) ->> 'id')::uuid;

select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000005', false) \g /dev/null
insert into tests.ids select 'pay_ana', (membership.submit_payment((select id from tests.ids where key = 'inv_ana'),
  'gcash', 'GC-CONFIRM-1', :'org_a' || '/' || :'ana' || '/proof-1.png') ->> 'id')::uuid;
insert into tests.ids select 'pay_ana2', (membership.submit_payment((select id from tests.ids where key = 'inv_ana2'),
  'bank', 'BANK-REJECT-1', :'org_a' || '/' || :'ana' || '/proof-1.png') ->> 'id')::uuid;

-- The treasurer records pending payments for the members without an account.
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
insert into membership.payments (org_id, invoice_id, amount_centavos, method, reference_no, status)
select :'org_a', id, 50000, 'cash', null, 'pending' from tests.ids where key in ('inv_lapsed', 'inv_new');
insert into tests.ids select 'pay_lapsed', p.id from membership.payments p
  where p.invoice_id = (select id from tests.ids where key = 'inv_lapsed');
insert into tests.ids select 'pay_new', p.id from membership.payments p
  where p.invoice_id = (select id from tests.ids where key = 'inv_new');
reset role;

\echo '== 1. Who may review'
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000005', false) \g /dev/null
select tests.expect_hint($$select membership.confirm_payment((select id from tests.ids where key = 'pay_ana'))$$,
  'P0002', 'payment_not_found', 'a member cannot confirm their own payment');
select tests.expect_hint($$select membership.waive_invoice((select id from tests.ids where key = 'inv_waive'), 'Please waive')$$,
  'P0002', 'invoice_not_found', 'a member cannot waive an invoice');
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000004', false) \g /dev/null
select tests.expect_hint($$select membership.confirm_payment((select id from tests.ids where key = 'pay_ana'))$$,
  'P0002', 'payment_not_found', 'another org''s admin cannot confirm');
select tests.expect_hint($$select membership.reject_payment((select id from tests.ids where key = 'pay_ana'), 'Not ours')$$,
  'P0002', 'payment_not_found', 'another org''s admin cannot reject');
reset role;
insert into membership.user_roles (user_id, role) values ('b0000000-0000-4000-8000-000000000006', 'admin');
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000006', false) \g /dev/null
select tests.expect_hint($$select membership.confirm_payment((select id from tests.ids where key = 'pay_ana'))$$,
  'P0002', 'payment_not_found', 'a platform admin (read-only) cannot confirm');
reset role;
delete from membership.user_roles where user_id = 'b0000000-0000-4000-8000-000000000006';
set role anon;
select set_config('request.jwt.claim.sub', '', false) \g /dev/null
select tests.expect_error($$select membership.confirm_payment('00000000-0000-4000-8000-000000000000')$$,
  '42501', 'anon cannot run confirm_payment');
reset role;

\echo '== 2. Confirming: active member extended by one period'
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
insert into tests.ids select 'rcpt_ana', (membership.confirm_payment((select id from tests.ids where key = 'pay_ana')) ->> 'receipt_id')::uuid;
select tests.expect_text($$select status || ' ' || confirmed_by || ' ' || (confirmed_at is not null)
  from membership.payments where id = (select id from tests.ids where key = 'pay_ana')$$,
  'confirmed b0000000-0000-4000-8000-000000000002 true', 'the payment records who confirmed it and when');
select tests.expect_text($$select status from membership.invoices where id = (select id from tests.ids where key = 'inv_ana')$$,
  'paid', 'the invoice is paid');
select tests.expect_text($$select status || ' ' || expires_on from membership.members where id = '$$ || :'ana' || $$'$$,
  'active ' || (:'ana_expires'::date + 365), 'the active member''s expiry moves to the end of the paid period');
select tests.expect_text($$select receipt_no from membership.receipts where id = (select id from tests.ids where key = 'rcpt_ana')$$,
  'OR-' || lpad((:receipts_a + 1)::text, 5, '0'), 'the receipt takes the org''s next receipt number');
select tests.expect_count($$select count(*) from membership.receipts where payment_id = (select id from tests.ids where key = 'pay_ana')$$,
  1, 'exactly one receipt for the payment');
select tests.expect_hint($$select membership.confirm_payment((select id from tests.ids where key = 'pay_ana'))$$,
  '55000', 'payment_not_pending', 'a confirmed payment cannot be confirmed again');
select tests.expect_count($$select count(*) from membership.receipts where payment_id = (select id from tests.ids where key = 'pay_ana')$$,
  1, 'still one receipt after the second attempt');
reset role;
select tests.expect_count($$select value from membership.org_counters where org_id = 'a0000000-0000-4000-8000-000000000001' and name = 'receipt_no'$$,
  :receipts_a + 1, 'the refused second confirm used no receipt number');
select tests.expect_text($$select to_email || ' ' || template || ' ' || status || ' ' || (payload ->> 'receipt_no') || ' ' || (payload ->> 'amount_centavos')
  from membership.outbox where template = 'payment.confirmed' and payload ->> 'invoice_no' =
  (select invoice_no from membership.invoices where id = (select id from tests.ids where key = 'inv_ana'))$$,
  :'ana_email' || ' payment.confirmed queued OR-' || lpad((:receipts_a + 1)::text, 5, '0') || ' 50000',
  'a payment.confirmed email is queued to the member''s own address');
select tests.expect_count($$select count(*) from membership.audit_log where action = 'payment.confirm'
  and target_id = (select id from tests.ids where key = 'pay_ana') and actor_id = 'b0000000-0000-4000-8000-000000000002'$$,
  1, 'confirming is audited with the treasurer as actor');
select tests.expect_count($$select count(*) from membership.member_status_history where member_id = '$$ || :'ana' || $$'
  and reason like 'Payment confirmed%'$$, 0, 'an active member''s status is unchanged (no history row)');

\echo '== 3. Confirming: lapsed and pending_payment members become active'
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
select tests.expect_text($$select membership.confirm_payment((select id from tests.ids where key = 'pay_lapsed')) ->> 'member_status'$$,
  'active', 'the owner confirms a payment for a lapsed member');
select tests.expect_text($$select status || ' ' || expires_on from membership.members where id = '$$ || :'lapsed' || $$'$$,
  'active ' || (current_date + 364), 'the lapsed member is active until the period end');
select tests.expect_count($$select count(*) from membership.member_status_history where member_id = '$$ || :'lapsed' || $$'
  and from_status = 'lapsed' and to_status = 'active' and changed_by = 'b0000000-0000-4000-8000-000000000001'
  and reason like 'Payment confirmed for invoice INV-%'$$, 1, 'the status change is in the history with the reason and officer');
select tests.expect_count($$select count(*) from (select membership.confirm_payment((select id from tests.ids where key = 'pay_new'))) x$$,
  1, 'a payment for a pending_payment member is confirmed');
select tests.expect_text($$select status || ' ' || joined_on || ' ' || expires_on from membership.members where id = '$$ || :'newbie' || $$'$$,
  'active ' || current_date || ' ' || make_date(extract(year from current_date)::int, 12, 31),
  'pending_payment -> active, joined today, expires 31 December (calendar-year org, invoice without period end)');
select tests.expect_text($$select member_no from membership.members where id = '$$ || :'newbie' || $$'$$,
  'SAA-' || lpad((:members_a + 1)::text, 5, '0'), 'a member without a number gets the next member number');
select tests.expect_text($$select string_agg(receipt_no, ',' order by receipt_no) from membership.receipts
  where payment_id in (select id from tests.ids where key in ('pay_lapsed', 'pay_new'))$$,
  'OR-' || lpad((:receipts_a + 2)::text, 5, '0') || ',OR-' || lpad((:receipts_a + 3)::text, 5, '0'),
  'receipt numbers run in sequence without gaps');
reset role;

\echo '== 4. Rejecting'
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
select tests.expect_hint($$select membership.reject_payment((select id from tests.ids where key = 'pay_ana2'), '  ')$$,
  '22023', 'invalid_reason', 'a rejection needs a reason');
select tests.expect_text($$select membership.reject_payment((select id from tests.ids where key = 'pay_ana2'),
  ' Amount does not match the invoice. ') ->> 'invoice_status'$$, 'open', 'the treasurer rejects with a reason; the invoice stays open');
select tests.expect_text($$select status || '|' || rejected_reason || '|' || confirmed_by || '|' || (confirmed_at is not null)
  from membership.payments where id = (select id from tests.ids where key = 'pay_ana2')$$,
  'rejected|Amount does not match the invoice.|b0000000-0000-4000-8000-000000000002|true',
  'the payment keeps the trimmed reason, the reviewer and the time');
select tests.expect_count($$select count(*) from membership.receipts where payment_id = (select id from tests.ids where key = 'pay_ana2')$$,
  0, 'a rejected payment gets no receipt');
select tests.expect_hint($$select membership.confirm_payment((select id from tests.ids where key = 'pay_ana2'))$$,
  '55000', 'payment_not_pending', 'a rejected payment cannot be confirmed');
reset role;
select tests.expect_count($$select count(*) from membership.outbox where template = 'payment.rejected'
  and to_email = '$$ || :'ana_email' || $$' and payload ->> 'reason' = 'Amount does not match the invoice.'$$,
  1, 'a payment.rejected email with the reason is queued to the member');
select tests.expect_count($$select count(*) from membership.audit_log where action = 'payment.reject'
  and target_id = (select id from tests.ids where key = 'pay_ana2')$$, 1, 'rejecting is audited');
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000005', false) \g /dev/null
select tests.expect_text($$select rejected_reason from membership.payments where id = (select id from tests.ids where key = 'pay_ana2')$$,
  'Amount does not match the invoice.', 'the member reads the reason');
select tests.expect_count($$select count(*) from (select membership.submit_payment((select id from tests.ids where key = 'inv_ana2'),
  'bank', 'BANK-RETRY-2', 'a0000000-0000-4000-8000-000000000001/$$ || :'ana' || $$/proof-1.png')) x$$,
  1, 'after a rejection the member sends a new proof');
reset role;

\echo '== 5. Waiving'
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
select tests.expect_hint($$select membership.waive_invoice((select id from tests.ids where key = 'inv_waive'), 'no')$$,
  '22023', 'invalid_reason', 'a waiver needs a reason of at least 3 characters');
select tests.expect_hint($$select membership.waive_invoice((select id from tests.ids where key = 'inv_ana2'), 'Board decision')$$,
  '55000', 'payment_pending', 'an invoice with a proof waiting for review cannot be waived');
select tests.expect_hint($$select membership.waive_invoice((select id from tests.ids where key = 'inv_ana'), 'Board decision')$$,
  '55000', 'invoice_not_open', 'a paid invoice cannot be waived');
select tests.expect_text($$select membership.waive_invoice((select id from tests.ids where key = 'inv_waive'),
  'Honorary member for 2041 (board resolution 12)') ->> 'status'$$, 'waived', 'the treasurer waives an open invoice');
select tests.expect_text($$select status || '|' || waived_reason from membership.invoices where id = (select id from tests.ids where key = 'inv_waive')$$,
  'waived|Honorary member for 2041 (board resolution 12)', 'the invoice shows waived with the reason');
select tests.expect_text($$select expires_on::text from membership.members where id = '$$ || :'lapsed' || $$'$$,
  '2041-12-31', 'the waived period counts as covered (expiry extended)');
reset role;
select tests.expect_count($$select count(*) from membership.audit_log where action = 'invoice.waive'
  and target_id = (select id from tests.ids where key = 'inv_waive') and actor_id = 'b0000000-0000-4000-8000-000000000002'$$,
  1, 'waiving is audited');

\echo '== 6. No direct writes around the functions'
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
update membership.payments set status = 'confirmed', confirmed_at = now()
  where invoice_id = (select id from tests.ids where key = 'inv_ana2') and status = 'pending';
select tests.expect_count($$select count(*) from membership.payments where invoice_id = (select id from tests.ids where key = 'inv_ana2')
  and status = 'confirmed'$$, 0, 'an officer cannot confirm a payment with a direct update');
select tests.expect_error($$insert into membership.receipts (org_id, payment_id, receipt_no)
  values ('a0000000-0000-4000-8000-000000000001', (select id from tests.ids where key = 'pay_ana2'), 'OR-FAKE')$$,
  '42501', 'an officer cannot insert a receipt directly');
select tests.expect_error($$update membership.invoices set status = 'paid' where id = (select id from tests.ids where key = 'inv_ana2')$$,
  '42501', 'an officer cannot mark an invoice paid directly');
select tests.expect_error($$update membership.invoices set status = 'open' where id = (select id from tests.ids where key = 'inv_waive')$$,
  '42501', 'an officer cannot reopen a waived invoice');
select tests.expect_error($$update membership.invoices set status = 'waived', waived_reason = 'x'
  where id = (select id from tests.ids where key = 'inv_ana2')$$, '42501', 'an officer cannot waive without waive_invoice()');
select tests.expect_error($$insert into membership.payments (org_id, invoice_id, amount_centavos, method, status, confirmed_at)
  values ('a0000000-0000-4000-8000-000000000001', (select id from tests.ids where key = 'inv_ana2'), 100, 'cash', 'confirmed', now())$$,
  '42501', 'an officer cannot insert an already confirmed payment');
update membership.invoices set status = 'void' where id = (select id from tests.ids where key = 'inv_void');
select tests.expect_text($$select status from membership.invoices where id = (select id from tests.ids where key = 'inv_void')$$,
  'void', 'an officer can still void an open invoice');

\echo '== 7. Receipts are visible to the member and officers only'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000005', false) \g /dev/null
select tests.expect_count($$select count(*) from membership.receipts where id = (select id from tests.ids where key = 'rcpt_ana')$$,
  1, 'the member reads their own receipt');
select tests.expect_count($$select count(*) from membership.receipts where payment_id in
  (select id from tests.ids where key in ('pay_lapsed', 'pay_new'))$$, 0, 'the member cannot read other members'' receipts');
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000006', false) \g /dev/null
select tests.expect_count($$select count(*) from membership.receipts where id = (select id from tests.ids where key = 'rcpt_ana')$$,
  0, 'a member of another org cannot read the receipt');
reset role;

\echo '== 8. membership_after_payment()'
select tests.expect_text($$select concat_ws(' ', new_status, new_joined_on, new_expires_on) from membership.membership_after_payment(
  'grace', '2025-01-01', '2026-12-01', '2026-12-02', '2027-12-01', 'year', 'anniversary', '2026-12-11')$$,
  'active 2025-01-01 2027-12-01', 'grace -> active, expiry = period end');
select tests.expect_text($$select concat_ws(' ', new_status, new_joined_on, new_expires_on) from membership.membership_after_payment(
  'active', '2025-01-01', '2028-06-30', '2026-01-01', '2026-12-31', 'year', 'calendar', '2026-12-11')$$,
  'active 2025-01-01 2028-06-30', 'an older period never shortens the expiry');
select tests.expect_text($$select concat_ws(' ', new_status, new_joined_on, new_expires_on) from membership.membership_after_payment(
  'suspended', '2025-01-01', '2026-12-31', '2027-01-01', '2027-12-31', 'year', 'calendar', '2026-12-11')$$,
  'suspended 2025-01-01 2027-12-31', 'a suspended member stays suspended but is extended');
select tests.expect_text($$select concat_ws(' ', new_status, new_joined_on, coalesce(new_expires_on::text, 'none')) from membership.membership_after_payment(
  'pending_payment', null, null, '2026-12-11', null, 'lifetime', 'calendar', '2026-12-11')$$,
  'active 2026-12-11 none', 'a lifetime level has no expiry');
select tests.expect_text($$select concat_ws(' ', new_status, new_joined_on, new_expires_on) from membership.membership_after_payment(
  'pending_payment', null, null, '2026-12-11', null, 'month', 'calendar', '2026-12-11')$$,
  'active 2026-12-11 2027-01-10', 'a monthly level without a period end gets one month');
select tests.expect_text($$select concat_ws(' ', new_status, new_joined_on, new_expires_on) from membership.membership_after_payment(
  'lapsed', '2020-01-01', '2024-12-31', '2025-01-01', '2025-12-31', 'year', 'calendar', '2026-12-11')$$,
  'lapsed 2020-01-01 2025-12-31', 'a period that is already over extends the expiry but does not reactivate');
select tests.expect_text($$select concat_ws(' ', new_status, new_joined_on, new_expires_on) from membership.membership_after_payment(
  'archived', '2020-01-01', '2024-12-31', '2025-01-01', '2025-12-31', 'year', 'calendar', '2026-12-11')$$,
  'archived 2020-01-01 2024-12-31', 'an archived member is unchanged');

rollback;
