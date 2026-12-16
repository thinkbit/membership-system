-- Checks for MEM-06-5 (dues & payments: Stretch), migration 20261211021532_dues_payments_stretch.sql:
--   * partial payments: a member sends less than the invoice amount; once confirmed the invoice
--     stays open with amount paid and balance (centavos), gets its own receipt, and the membership
--     is not changed yet; the default amount is the remaining balance
--   * the confirmed payments reaching the invoice amount mark it paid and extend / activate the
--     membership exactly once (one history row, expiry moved once)
--   * a payment above the remaining balance is refused: by submit_payment(), by the insert trigger
--     (officer-recorded payments) and by confirm_payment(); amounts below ₱0.01 are refused
--   * an invoice with confirmed payments cannot be voided or lowered below what was paid
--   * payments_report(): officers and platform admins only, one row per invoice of the period with
--     the confirmed amount paid; bad periods refused
-- Run with: bash supabase/tests/run.sh dues_payments_stretch (local throwaway Postgres only).
-- Runs in one transaction and rolls back.
--
-- Seed actors: Org A (a..01, calendar year) owner b..01, treasurer b..02, member Ana b..05 (active);
-- Org B (a..02) owner b..03, admin b..04. Platform admin b..08 is created here.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned

begin;

create schema tests;
grant usage on schema tests to anon, authenticated;

create function tests.expect_hint(stmt text, code text, hint text, label text) returns text
language plpgsql as $$
declare
  v_hint text;
begin
  begin
    execute stmt;
  exception when others then
    get stacked diagnostics v_hint = pg_exception_hint;
    if sqlstate = code and (hint is null or v_hint is not distinct from hint) then
      return 'PASS: ' || label || ' (' || sqlstate || coalesce(' ' || v_hint, '') || ')';
    end if;
    raise exception 'FAIL: % -> unexpected error % hint % %', label, sqlstate, v_hint, sqlerrm;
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

create table tests.ids (key text primary key, id uuid);
grant select, insert on tests.ids to anon, authenticated;
create function tests.id(k text) returns uuid language sql stable as $$ select id from tests.ids where key = k $$;
grant execute on function tests.id(text) to anon, authenticated;

create function tests.act(actor uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(actor::text, ''), false);
  if actor is null then
    execute 'set role anon';
  else
    execute 'set role authenticated';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Fixtures (as the superuser)
-- ---------------------------------------------------------------------------------------------
\set org_a a0000000-0000-4000-8000-000000000001
\set org_b a0000000-0000-4000-8000-000000000002
\set treasurer_a b0000000-0000-4000-8000-000000000002
\set admin_b b0000000-0000-4000-8000-000000000004
\set ana_user b0000000-0000-4000-8000-000000000005
\set padmin b0000000-0000-4000-8000-000000000008

insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values (:'padmin', 'authenticated', 'authenticated', 'platform.stretch@example.com', '{}', '{"full_name": "Pat Platform"}', now(), now());
insert into membership.user_roles (user_id, role) values (:'padmin', 'admin');

select id as ana, expires_on as ana_expires from membership.members
where org_id = :'org_a' and profile_id = :'ana_user' \gset
select m.id as lapsed from membership.members m
join membership.membership_levels l on l.org_id = m.org_id and l.id = m.level_id
where m.org_id = :'org_a' and m.status = 'lapsed' and l.period <> 'lifetime' order by m.member_no limit 1 \gset
insert into tests.ids values ('ana', :'ana'), ('lapsed', :'lapsed');

insert into storage.objects (bucket_id, name, metadata) values
  ('payment-proofs', :'org_a' || '/' || :'ana' || '/part-1.png', '{"mimetype": "image/png", "size": 1000}'),
  ('payment-proofs', :'org_a' || '/' || :'ana' || '/part-2.png', '{"mimetype": "image/png", "size": 1000}');

-- Treasurer: Ana's ₱1,000.00 invoice for 2060, the lapsed member's ₱500.00 invoice from today,
-- and invoices to void, lower and over-confirm. Report period: 2060.
select tests.act(:'treasurer_a');
insert into tests.ids select 'inv_ana', (membership.issue_invoice(:'org_a', :'ana', 100000, current_date + 14,
  date '2060-01-01', date '2060-12-31') ->> 'id')::uuid;
insert into tests.ids select 'inv_lapsed', (membership.issue_invoice(:'org_a', :'lapsed', 50000, current_date + 14,
  current_date, current_date + 364) ->> 'id')::uuid;
insert into tests.ids select 'inv_lower', (membership.issue_invoice(:'org_a', :'lapsed', 50000, current_date + 14,
  date '2060-02-01', date '2060-12-31') ->> 'id')::uuid;
insert into tests.ids select 'inv_over', (membership.issue_invoice(:'org_a', :'lapsed', 50000, current_date + 14,
  date '2060-03-01', date '2060-12-31') ->> 'id')::uuid;
insert into tests.ids select 'inv_waive', (membership.issue_invoice(:'org_a', :'lapsed', 40000, current_date + 14,
  date '2060-04-01', date '2060-12-31') ->> 'id')::uuid;
reset role;

\echo '== 1. Submitting a partial payment'
select tests.act(:'ana_user');
select tests.expect_hint($$select membership.submit_payment(tests.id('inv_ana'), 'gcash', 'PART-OVER-1',
  'a0000000-0000-4000-8000-000000000001/' || tests.id('ana') || '/part-1.png', 100001)$$,
  '22023', 'amount_exceeds_balance', 'a payment of ₱1,000.01 on a ₱1,000.00 invoice is refused');
select tests.expect_hint($$select membership.submit_payment(tests.id('inv_ana'), 'gcash', 'PART-ZERO-1',
  'a0000000-0000-4000-8000-000000000001/' || tests.id('ana') || '/part-1.png', 0)$$,
  '22023', 'invalid_amount', 'a payment of ₱0.00 is refused');
insert into tests.ids select 'pay_1', (membership.submit_payment(tests.id('inv_ana'), 'gcash', 'PART-ONE-1',
  :'org_a' || '/' || :'ana' || '/part-1.png', 30000) ->> 'id')::uuid;
select tests.expect_text($$select amount_centavos::text || ' ' || status from membership.payments where id = tests.id('pay_1')$$,
  '30000 pending', 'Ana sends ₱300.00 of ₱1,000.00');
reset role;

\echo '== 2. Confirming a partial payment keeps the invoice open'
select tests.act(:'treasurer_a');
select tests.expect_text($$select (r ->> 'invoice_status') || ' ' || (r ->> 'paid_centavos') || ' ' || (r ->> 'balance_centavos')
  from membership.confirm_payment(tests.id('pay_1')) r$$, 'open 30000 70000', 'confirm returns open, paid 30000, balance 70000');
select tests.expect_text($$select status from membership.invoices where id = tests.id('inv_ana')$$,
  'open', 'the invoice stays open');
select tests.expect_text($$select count(*)::text from membership.receipts r join membership.payments p on p.id = r.payment_id
  where p.invoice_id = tests.id('inv_ana')$$, '1', 'the partial payment gets a receipt');
reset role;
select tests.expect_text($$select (payload ->> 'balance_centavos') || ' ' || (payload ->> 'invoice_status') from membership.outbox
  where template = 'payment.confirmed' and payload ->> 'invoice_no' = (select invoice_no from membership.invoices where id = tests.id('inv_ana'))$$,
  '70000 open', 'the email tells the member the balance');
select tests.expect_text(format($$select coalesce(expires_on::text, 'none') from membership.members where id = %L$$, :'ana'),
  coalesce(:'ana_expires', 'none'), 'Ana''s expiry is not changed by a partial payment');

\echo '== 3. The balance limits the next payment'
select tests.act(:'ana_user');
select tests.expect_hint($$select membership.submit_payment(tests.id('inv_ana'), 'bank', 'PART-OVER-2',
  'a0000000-0000-4000-8000-000000000001/' || tests.id('ana') || '/part-2.png', 70001)$$,
  '22023', 'amount_exceeds_balance', 'more than the ₱700.00 balance is refused');
insert into tests.ids select 'pay_2', (membership.submit_payment(tests.id('inv_ana'), 'bank', 'PART-TWO-2',
  :'org_a' || '/' || :'ana' || '/part-2.png') ->> 'id')::uuid;
select tests.expect_text($$select amount_centavos::text from membership.payments where id = tests.id('pay_2')$$,
  '70000', 'without an amount the payment is the remaining balance');
reset role;

\echo '== 4. The last payment marks the invoice paid and extends once'
select tests.act(:'treasurer_a');
select tests.expect_text($$select (r ->> 'invoice_status') || ' ' || (r ->> 'paid_centavos') || ' ' || (r ->> 'balance_centavos')
  from membership.confirm_payment(tests.id('pay_2')) r$$, 'paid 100000 0', 'confirm returns paid, paid 100000, balance 0');
select tests.expect_text($$select status from membership.invoices where id = tests.id('inv_ana')$$, 'paid', 'the invoice is paid');
select tests.expect_text($$select count(*)::text from membership.receipts r join membership.payments p on p.id = r.payment_id
  where p.invoice_id = tests.id('inv_ana')$$, '2', 'one receipt per confirmed payment');
reset role;
select tests.expect_text(format($$select expires_on::text from membership.members where id = %L$$, :'ana'),
  '2060-12-31', 'Ana''s membership is extended to the period end');

-- Lapsed member, officer-recorded cash payments: ₱200 then ₱300.
select tests.act(:'treasurer_a');
select tests.expect_hint($$insert into membership.payments (org_id, invoice_id, amount_centavos, method, status)
  values ('a0000000-0000-4000-8000-000000000001', tests.id('inv_lapsed'), 50001, 'cash', 'pending')$$,
  '22023', 'amount_exceeds_balance', 'an officer cannot record more than the balance');
insert into membership.payments (org_id, invoice_id, amount_centavos, method, status)
values (:'org_a', tests.id('inv_lapsed'), 20000, 'cash', 'pending');
select membership.confirm_payment(p.id) from membership.payments p
where p.invoice_id = tests.id('inv_lapsed') and p.status = 'pending' \g /dev/null
reset role;
select tests.expect_text(format($$select status from membership.members where id = %L$$, :'lapsed'),
  'lapsed', 'a partial payment does not activate a lapsed member');
select tests.act(:'treasurer_a');
insert into membership.payments (org_id, invoice_id, amount_centavos, method, status)
values (:'org_a', tests.id('inv_lapsed'), 30000, 'cash', 'pending');
select membership.confirm_payment(p.id) from membership.payments p
where p.invoice_id = tests.id('inv_lapsed') and p.status = 'pending' \g /dev/null
reset role;
select tests.expect_text(format($$select status || ' ' || expires_on::text from membership.members where id = %L$$, :'lapsed'),
  'active ' || (current_date + 364)::text, 'the full payment activates the member to the period end');
select tests.expect_text(format($$select count(*)::text from membership.member_status_history
  where member_id = %L and to_status = 'active' and reason like 'Payment confirmed for invoice %%'$$, :'lapsed'),
  '1', 'one status change for the two payments');

\echo '== 5. Confirming refuses a payment above the balance'
select tests.act(:'treasurer_a');
insert into membership.payments (org_id, invoice_id, amount_centavos, method, status)
values (:'org_a', tests.id('inv_over'), 50000, 'cash', 'pending');
-- The officer lowers the open invoice after the payment was recorded.
update membership.invoices set amount_centavos = 40000 where id = tests.id('inv_over');
select tests.expect_hint($$select membership.confirm_payment((select id from membership.payments
  where invoice_id = tests.id('inv_over') and status = 'pending'))$$,
  '22023', 'amount_exceeds_balance', 'confirming ₱500.00 on a ₱400.00 balance is refused');
select tests.expect_text($$select status from membership.payments where invoice_id = tests.id('inv_over')$$,
  'pending', 'the refused payment is still waiting');

\echo '== 6. Invoices with confirmed payments'
insert into membership.payments (org_id, invoice_id, amount_centavos, method, status)
values (:'org_a', tests.id('inv_lower'), 10000, 'cash', 'pending');
select membership.confirm_payment(p.id) from membership.payments p
where p.invoice_id = tests.id('inv_lower') and p.status = 'pending' \g /dev/null
select tests.expect_hint($$update membership.invoices set status = 'void' where id = tests.id('inv_lower')$$,
  '55000', 'invoice_has_payments', 'a partly paid invoice cannot be voided');
select tests.expect_hint($$update membership.invoices set amount_centavos = 9999 where id = tests.id('inv_lower')$$,
  '22023', 'amount_below_paid', 'the amount cannot go below what was paid');
update membership.invoices set amount_centavos = 10000 where id = tests.id('inv_lower');
select tests.expect_text($$select status || ' ' || amount_centavos from membership.invoices where id = tests.id('inv_lower')$$,
  'open 10000', 'lowering to exactly the paid amount is allowed (stays open until a payment closes it)');
-- Waive the rest of a partly paid invoice.
insert into membership.payments (org_id, invoice_id, amount_centavos, method, status)
values (:'org_a', tests.id('inv_waive'), 15000, 'cash', 'pending');
select membership.confirm_payment(p.id) from membership.payments p
where p.invoice_id = tests.id('inv_waive') and p.status = 'pending' \g /dev/null
select tests.expect_text($$select membership.waive_invoice(tests.id('inv_waive'), 'Hardship, rest waived') ->> 'status'$$,
  'waived', 'the balance of a partly paid invoice can be waived');
reset role;

\echo '== 7. payments_report()'
select tests.act(:'treasurer_a');
select tests.expect_text($$select string_agg(status || ':' || amount_centavos || ':' || paid_centavos, ',' order by invoice_no)
  from membership.payments_report('a0000000-0000-4000-8000-000000000001', date '2060-01-01', date '2060-12-31')$$,
  'paid:100000:100000,open:10000:10000,open:40000:0,waived:40000:15000',
  'treasurer: one row per 2060 invoice with the confirmed amount paid');
select tests.expect_text($$select count(*)::text from membership.payments_report('a0000000-0000-4000-8000-000000000001',
  date '2060-01-01', date '2060-01-31')$$, '1', 'the period limits the rows (January 2060)');
select tests.expect_text($$select member_name from membership.payments_report('a0000000-0000-4000-8000-000000000001',
  date '2060-01-01', date '2060-01-31')$$, (select full_name from membership.members where id = :'ana'), 'rows carry the member name');
select tests.expect_hint($$select * from membership.payments_report('a0000000-0000-4000-8000-000000000001',
  date '2060-12-31', date '2060-01-01')$$, '22023', 'invalid_period', 'an end before the start is refused');
select tests.expect_hint($$select * from membership.payments_report('a0000000-0000-4000-8000-000000000001',
  date '2050-01-01', date '2060-01-01')$$, '22023', 'invalid_period', 'more than 5 years is refused');
reset role;
select tests.act(:'padmin');
select tests.expect_text($$select count(*)::text from membership.payments_report('a0000000-0000-4000-8000-000000000001',
  date '2060-01-01', date '2060-12-31')$$, '4', 'a platform admin can read the report');
reset role;
select tests.act(:'ana_user');
select tests.expect_hint($$select * from membership.payments_report('a0000000-0000-4000-8000-000000000001',
  date '2060-01-01', date '2060-12-31')$$, '42501', null, 'a member cannot read the report');
reset role;
select tests.act(:'admin_b');
select tests.expect_hint($$select * from membership.payments_report('a0000000-0000-4000-8000-000000000001',
  date '2060-01-01', date '2060-12-31')$$, '42501', null, 'another org''s admin cannot read the report');
reset role;
select tests.act(null);
select tests.expect_hint($$select * from membership.payments_report('a0000000-0000-4000-8000-000000000001',
  date '2060-01-01', date '2060-12-31')$$, '42501', null, 'anon cannot read the report');
reset role;

\echo '== 8. Internal helpers are not callable'
select tests.act(:'treasurer_a');
select tests.expect_hint($$select membership.invoice_paid_centavos('a0000000-0000-4000-8000-000000000001', tests.id('inv_ana'))$$,
  '42501', null, 'invoice_paid_centavos() is internal');
reset role;

rollback;
