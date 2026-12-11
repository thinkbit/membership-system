-- Checks for MEM-06-3 (dues & payments: Test). Who can reach which finance rows, and the fixes in
-- migration 20261211012805_dues_payments_test_fixes.sql:
--   1. members read only their own invoices, payments and receipts (not another member's, not
--      another org's), and only their own proof files; anon reads nothing
--   2. a member submits a pending payment only for their own open invoice, and cannot confirm,
--      reject, waive, issue, or write payments / receipts / invoice states directly
--   3. proofs: the payment-proofs bucket is private, 5 MB, JPG/PNG/PDF; submit_payment() refuses
--      a WebP or oversized file (fix) and a file from another member's folder
--   4. reference numbers: reused in the org (same or other method, fix; another member) refused
--      with 23505 reference_used; another org may use the same number; a rejected one is free
--   5. a treasurer manages finance rows only in their own org
--   6. a platform admin reads every org's finance rows but cannot write any
--   7. confirming the same payment twice: one receipt, one receipt number, the membership
--      extended once, one email, one audit row
--   8. expiry after a confirmed payment for yearly (calendar and anniversary), monthly and
--      lifetime levels, end to end and through membership_after_payment(); a lifetime member
--      never gets an expiry from an invoice's period end (fix)
-- Run with: bash supabase/tests/run.sh dues_payments_security (local throwaway Postgres only).
-- Runs in one transaction and rolls back. Dates are relative to current_date.
--
-- Seed actors: Org A (a..01, calendar year) owner b..01, treasurer b..02, member Ana b..05;
-- Org B (a..02, anniversary year) owner b..03, admin b..04, member Ben b..06. This file adds
-- Carla (b..07, a second member of Org A) and a platform admin (b..08, no org role).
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
  return 'PASS: ' || label || ' (' || coalesce(v, 'null') || ')';
end;
$$;

-- Number of rows an UPDATE / DELETE touched (RLS hides rows silently instead of raising).
create function tests.expect_rows(stmt text, expected bigint, label text) returns text
language plpgsql as $$
declare
  n bigint;
begin
  execute stmt;
  get diagnostics n = row_count;
  if n is distinct from expected then
    raise exception 'FAIL: % -> % rows changed, expected %', label, n, expected;
  end if;
  return 'PASS: ' || label || ' (' || n || ' rows)';
end;
$$;

grant execute on all functions in schema tests to anon, authenticated;

create table tests.ids (key text primary key, id uuid);
grant select, insert on tests.ids to anon, authenticated;
create function tests.id(k text) returns uuid language sql stable as $$ select id from tests.ids where key = k $$;
grant execute on function tests.id(text) to anon, authenticated;

-- Acts as a user: role authenticated with that auth.uid(), or anon when actor is null.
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
\set owner_a b0000000-0000-4000-8000-000000000001
\set treasurer_a b0000000-0000-4000-8000-000000000002
\set owner_b b0000000-0000-4000-8000-000000000003
\set ana_user b0000000-0000-4000-8000-000000000005
\set ben_user b0000000-0000-4000-8000-000000000006
\set carla_user b0000000-0000-4000-8000-000000000007
\set padmin b0000000-0000-4000-8000-000000000008

insert into auth.users (id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
  (:'carla_user', 'authenticated', 'authenticated', 'carla.security@example.com', '{}', '{"full_name": "Carla Fixture"}', now(), now()),
  (:'padmin', 'authenticated', 'authenticated', 'platform.security@example.com', '{}', '{"full_name": "Pat Platform"}', now(), now());
insert into membership.user_roles (user_id, role) values (:'padmin', 'admin');

select id as ana from membership.members where org_id = :'org_a' and profile_id = :'ana_user' \gset
select id as ben from membership.members where org_id = :'org_b' and profile_id = :'ben_user' \gset
-- Carla: another active member of Org A, linked to her account.
select id as carla from membership.members
where org_id = :'org_a' and status = 'active' and profile_id is null order by member_no limit 1 \gset
update membership.members set profile_id = :'carla_user', email = 'carla.security@example.com' where id = :'carla';
insert into tests.ids values ('ana', :'ana'), ('ben', :'ben'), ('carla', :'carla');

-- Proof files (metadata as Storage fills it on upload).
insert into storage.objects (bucket_id, name, metadata) values
  ('payment-proofs', :'org_a' || '/' || :'ana' || '/ana-1.png', '{"mimetype": "image/png", "size": 120000}'),
  ('payment-proofs', :'org_a' || '/' || :'ana' || '/ana-2.pdf', '{"mimetype": "application/pdf", "size": 300000}'),
  ('payment-proofs', :'org_a' || '/' || :'ana' || '/ana-webp.webp', '{"mimetype": "image/webp", "size": 1000}'),
  ('payment-proofs', :'org_a' || '/' || :'ana' || '/ana-big.png', '{"mimetype": "image/png", "size": 5242881}'),
  ('payment-proofs', :'org_a' || '/' || :'ana' || '/ana-5mb.jpg', '{"mimetype": "image/jpeg", "size": 5242880}'),
  ('payment-proofs', :'org_a' || '/' || :'carla' || '/carla-1.jpg', '{"mimetype": "image/jpeg", "size": 80000}'),
  ('payment-proofs', :'org_b' || '/' || :'ben' || '/ben-1.png', '{"mimetype": "image/png", "size": 90000}');

-- Invoices: Org A treasurer for Ana and Carla, Org B owner for Ben. Periods far in the future so
-- they never collide with seed invoices.
select tests.act(:'treasurer_a');
insert into tests.ids select 'inv_ana', (membership.issue_invoice(:'org_a', :'ana', 50000, current_date + 14,
  date '2050-01-01', date '2050-12-31') ->> 'id')::uuid;
insert into tests.ids select 'inv_ana_open', (membership.issue_invoice(:'org_a', :'ana', 50000, current_date + 14,
  date '2051-01-01', date '2051-12-31') ->> 'id')::uuid;
insert into tests.ids select 'inv_ana_void', (membership.issue_invoice(:'org_a', :'ana', 50000, current_date + 14,
  date '2052-01-01', date '2052-12-31') ->> 'id')::uuid;
insert into tests.ids select 'inv_carla', (membership.issue_invoice(:'org_a', :'carla', 50000, current_date + 14,
  date '2050-01-01', date '2050-12-31') ->> 'id')::uuid;
insert into tests.ids select 'inv_carla2', (membership.issue_invoice(:'org_a', :'carla', 20000, current_date + 14,
  date '2051-01-01', date '2051-12-31') ->> 'id')::uuid;
update membership.invoices set status = 'void' where id = tests.id('inv_ana_void');

select tests.act(:'owner_b');
insert into tests.ids select 'inv_ben', (membership.issue_invoice(:'org_b', :'ben', 15000, current_date + 14,
  date '2050-01-01', date '2050-01-31') ->> 'id')::uuid;
insert into tests.ids select 'inv_ben2', (membership.issue_invoice(:'org_b', :'ben', 15000, current_date + 14,
  date '2050-02-01', date '2050-02-28') ->> 'id')::uuid;

-- Payments: each member submits a proof; Ana's and Ben's are confirmed (receipts).
select tests.act(:'ana_user');
insert into tests.ids select 'pay_ana', (membership.submit_payment(tests.id('inv_ana'), 'gcash', 'GC-ANA-0001',
  :'org_a' || '/' || :'ana' || '/ana-1.png') ->> 'id')::uuid;
select tests.act(:'carla_user');
insert into tests.ids select 'pay_carla', (membership.submit_payment(tests.id('inv_carla'), 'bank', 'BANK-CARLA-01',
  :'org_a' || '/' || :'carla' || '/carla-1.jpg') ->> 'id')::uuid;
select tests.act(:'ben_user');
insert into tests.ids select 'pay_ben', (membership.submit_payment(tests.id('inv_ben'), 'gcash', 'GC-BEN-0001',
  :'org_b' || '/' || :'ben' || '/ben-1.png') ->> 'id')::uuid;

select tests.act(:'treasurer_a');
insert into tests.ids select 'rcpt_ana', (membership.confirm_payment(tests.id('pay_ana')) ->> 'receipt_id')::uuid;
select tests.act(:'owner_b');
insert into tests.ids select 'rcpt_ben', (membership.confirm_payment(tests.id('pay_ben')) ->> 'receipt_id')::uuid;
-- Ben sends a second proof that stays pending (Org B's queue).
select tests.act(:'ben_user');
insert into tests.ids select 'pay_ben2', (membership.submit_payment(tests.id('inv_ben2'), 'bank', 'BANK-BEN-0002',
  :'org_b' || '/' || :'ben' || '/ben-1.png') ->> 'id')::uuid;

reset role;

-- What each member owns (counted as the superuser, compared below with what RLS shows them).
create table tests.owned as
select m.profile_id as who,
       (select count(*) from membership.invoices i where i.org_id = m.org_id and i.member_id = m.id) as invoices,
       (select count(*) from membership.payments p join membership.invoices i on i.id = p.invoice_id
         where i.member_id = m.id) as payments,
       (select count(*) from membership.receipts r join membership.payments p on p.id = r.payment_id
         join membership.invoices i on i.id = p.invoice_id where i.member_id = m.id) as receipts
from membership.members m
where m.id in (:'ana', :'ben', :'carla');
grant select on tests.owned to authenticated;

-- =============================================================================================
-- 1. Members read only their own invoices, payments, receipts and proofs
-- =============================================================================================
select tests.act(:'ana_user');
select tests.expect_count($$select count(*) from membership.invoices$$,
  (select invoices from tests.owned where who = :'ana_user'), 'Ana sees exactly her own invoices');
select tests.expect_count($$select count(*) from membership.payments$$,
  (select payments from tests.owned where who = :'ana_user'), 'Ana sees exactly her own payments');
select tests.expect_count($$select count(*) from membership.receipts$$,
  (select receipts from tests.owned where who = :'ana_user'), 'Ana sees exactly her own receipts');
select tests.expect_count($$select count(*) from membership.receipts where id = tests.id('rcpt_ana')$$, 1,
  'Ana reads her receipt');
select tests.expect_count(format('select count(*) from membership.invoices where member_id <> %L', :'ana'), 0,
  'none of the invoices Ana sees belong to someone else');
select tests.expect_count($$select count(*) from membership.invoices where id in (tests.id('inv_carla'), tests.id('inv_carla2'))$$, 0,
  'another member''s invoices in the same org return nothing');
select tests.expect_count($$select count(*) from membership.payments where id = tests.id('pay_carla')$$, 0,
  'another member''s payment in the same org returns nothing');
select tests.expect_count($$select count(*) from membership.invoices where org_id = 'a0000000-0000-4000-8000-000000000002'$$, 0,
  'another org''s invoices return nothing');
select tests.expect_count($$select count(*) from membership.payments where id in (tests.id('pay_ben'), tests.id('pay_ben2'))$$, 0,
  'another org''s payments return nothing');
select tests.expect_count($$select count(*) from membership.receipts where id = tests.id('rcpt_ben')$$, 0,
  'another org''s receipt returns nothing');

select tests.act(:'carla_user');
select tests.expect_count($$select count(*) from membership.invoices$$,
  (select invoices from tests.owned where who = :'carla_user'), 'Carla sees exactly her own invoices');
select tests.expect_count($$select count(*) from membership.receipts where id = tests.id('rcpt_ana')$$, 0,
  'Carla cannot read Ana''s receipt');
select tests.expect_count($$select count(*) from membership.payments where id = tests.id('pay_ana')$$, 0,
  'Carla cannot read Ana''s payment');

select tests.act(:'ben_user');
select tests.expect_count($$select count(*) from membership.invoices$$,
  (select invoices from tests.owned where who = :'ben_user'), 'Ben (Org B) sees exactly his own invoices');
select tests.expect_count($$select count(*) from membership.payments$$,
  (select payments from tests.owned where who = :'ben_user'), 'Ben sees exactly his own payments');
select tests.expect_count($$select count(*) from membership.receipts$$,
  (select receipts from tests.owned where who = :'ben_user'), 'Ben sees exactly his own receipts');
select tests.expect_count($$select count(*) from membership.receipts where id = tests.id('rcpt_ana')$$, 0,
  'Ben cannot read a receipt of Org A');

-- Proof files: the paying member and the org's officers only.
select tests.act(:'ana_user');
select tests.expect_count(format($$select count(*) from storage.objects where bucket_id = 'payment-proofs' and name = %L$$,
  :'org_a' || '/' || :'ana' || '/ana-1.png'), 1, 'Ana opens her own proof');
select tests.expect_count(format($$select count(*) from storage.objects where bucket_id = 'payment-proofs' and name in (%L, %L)$$,
  :'org_a' || '/' || :'carla' || '/carla-1.jpg', :'org_b' || '/' || :'ben' || '/ben-1.png'), 0,
  'Ana cannot open another member''s or another org''s proof');
select tests.act(:'carla_user');
select tests.expect_count(format($$select count(*) from storage.objects where bucket_id = 'payment-proofs' and name like %L$$,
  :'org_a' || '/' || :'ana' || '/%'), 0, 'Carla cannot open Ana''s proofs');
select tests.act(:'treasurer_a');
select tests.expect_count(format($$select count(*) from storage.objects where bucket_id = 'payment-proofs' and name in (%L, %L)$$,
  :'org_a' || '/' || :'ana' || '/ana-1.png', :'org_a' || '/' || :'carla' || '/carla-1.jpg'), 2,
  'Org A''s treasurer opens Org A''s proofs');
select tests.expect_count(format($$select count(*) from storage.objects where bucket_id = 'payment-proofs' and name = %L$$,
  :'org_b' || '/' || :'ben' || '/ben-1.png'), 0, 'Org A''s treasurer cannot open Org B''s proof');
select tests.act(:'owner_b');
select tests.expect_count(format($$select count(*) from storage.objects where bucket_id = 'payment-proofs' and name like %L$$,
  :'org_a' || '/%'), 0, 'Org B''s owner cannot open Org A''s proofs');

-- Anon: nothing at all.
select tests.act(null);
select tests.expect_error($$select count(*) from membership.invoices$$, '42501', 'anon cannot read invoices');
select tests.expect_error($$select count(*) from membership.payments$$, '42501', 'anon cannot read payments');
select tests.expect_error($$select count(*) from membership.receipts$$, '42501', 'anon cannot read receipts');
select tests.expect_count($$select count(*) from storage.objects where bucket_id = 'payment-proofs'$$, 0,
  'anon cannot open any proof');
select tests.expect_error($$select membership.submit_payment(tests.id('inv_ana_open'), 'gcash', 'ANON-0001', 'x/y/z.png')$$,
  '42501', 'anon cannot submit a payment');

-- =============================================================================================
-- 2. Members submit only for their own open invoice and cannot review or write finance rows
-- =============================================================================================
select tests.act(:'ana_user');
select tests.expect_hint(format($$select membership.submit_payment(tests.id('inv_carla2'), 'gcash', 'GC-ANA-X001', %L)$$,
  :'org_a' || '/' || :'ana' || '/ana-2.pdf'), 'P0002', 'invoice_not_found', 'Ana cannot pay Carla''s invoice');
select tests.expect_hint(format($$select membership.submit_payment(tests.id('inv_ben2'), 'gcash', 'GC-ANA-X002', %L)$$,
  :'org_a' || '/' || :'ana' || '/ana-2.pdf'), 'P0002', 'invoice_not_found', 'Ana cannot pay another org''s invoice');
select tests.expect_hint(format($$select membership.submit_payment(tests.id('inv_ana'), 'gcash', 'GC-ANA-X003', %L)$$,
  :'org_a' || '/' || :'ana' || '/ana-2.pdf'), '55000', 'invoice_not_open', 'Ana cannot pay her paid invoice again');
select tests.expect_hint(format($$select membership.submit_payment(tests.id('inv_ana_void'), 'gcash', 'GC-ANA-X004', %L)$$,
  :'org_a' || '/' || :'ana' || '/ana-2.pdf'), '55000', 'invoice_not_open', 'Ana cannot pay a void invoice');
select tests.expect_hint(format($$select membership.submit_payment(tests.id('inv_ana_open'), 'cash', 'CASH-0001', %L)$$,
  :'org_a' || '/' || :'ana' || '/ana-2.pdf'), '22023', 'invalid_method', 'members cannot record cash');
select tests.expect_hint(format($$select membership.submit_payment(tests.id('inv_ana_open'), 'gcash', 'GC-ANA-X005', %L)$$,
  :'org_a' || '/' || :'carla' || '/carla-1.jpg'), '22023', 'invalid_proof', 'Ana cannot attach Carla''s proof file');
select tests.expect_error(format($$insert into storage.objects (bucket_id, name) values ('payment-proofs', %L)$$,
  :'org_a' || '/' || :'carla' || '/planted.png'), '42501', 'Ana cannot upload into Carla''s proof folder');
select tests.expect_error(format($$insert into storage.objects (bucket_id, name) values ('payment-proofs', %L)$$,
  :'org_b' || '/' || :'ana' || '/planted.png'), '42501', 'Ana cannot upload into another org''s folder');

insert into tests.ids select 'pay_ana_open', (membership.submit_payment(tests.id('inv_ana_open'), 'bank', 'BANK-ANA-0002',
  :'org_a' || '/' || :'ana' || '/ana-2.pdf') ->> 'id')::uuid;
select tests.expect_text($$select status || ' ' || amount_centavos || ' ' || (confirmed_by is null)::text
  from membership.payments where id = tests.id('pay_ana_open')$$, 'pending 50000 true',
  'Ana submits a pending payment for her own open invoice, for the invoice amount');
select tests.expect_text($$select status from membership.invoices where id = tests.id('inv_ana_open')$$, 'open',
  'the invoice stays open until an officer confirms');

select tests.expect_hint($$select membership.confirm_payment(tests.id('pay_ana_open'))$$, 'P0002', 'payment_not_found',
  'Ana cannot confirm her own payment');
select tests.expect_hint($$select membership.reject_payment(tests.id('pay_ana_open'), 'no reason')$$, 'P0002', 'payment_not_found',
  'Ana cannot reject a payment');
select tests.expect_hint($$select membership.waive_invoice(tests.id('inv_ana_open'), 'please')$$, 'P0002', 'invoice_not_found',
  'Ana cannot waive her invoice');
select tests.expect_error(format($$select membership.issue_invoice(%L, %L, 100, current_date, date '2060-01-01', null)$$,
  :'org_a', :'ana'), '42501', 'Ana cannot issue an invoice');
select tests.expect_rows($$update membership.payments set status = 'confirmed', confirmed_at = now() where id = tests.id('pay_ana_open')$$, 0,
  'Ana cannot mark her payment confirmed directly');
select tests.expect_rows($$update membership.invoices set status = 'void' where id = tests.id('inv_ana_open')$$, 0,
  'Ana cannot change her invoice');
select tests.expect_rows($$delete from membership.payments where id = tests.id('pay_ana_open')$$, 0,
  'Ana cannot delete her payment');
select tests.expect_error($$insert into membership.payments (org_id, invoice_id, amount_centavos, method, reference_no, status)
  values ('a0000000-0000-4000-8000-000000000001', tests.id('inv_ana_open'), 1, 'gcash', 'GC-DIRECT-1', 'pending')$$, '42501',
  'Ana cannot insert a payment directly (and choose the amount)');
select tests.expect_error($$insert into membership.receipts (org_id, payment_id, receipt_no)
  values ('a0000000-0000-4000-8000-000000000001', tests.id('pay_ana_open'), 'OR-FAKE1')$$, '42501',
  'Ana cannot write a receipt');
select tests.expect_error($$insert into membership.invoices (org_id, member_id, invoice_no, amount_centavos, due_on, status)
  values ('a0000000-0000-4000-8000-000000000001', tests.id('ana'), 'INV-FAKE1', 1, current_date, 'paid')$$, '42501',
  'Ana cannot create an invoice');
reset role;
select tests.expect_text($$select status from membership.payments where id = tests.id('pay_ana_open')$$, 'pending',
  'Ana''s payment is still pending after her attempts');

-- =============================================================================================
-- 3. Proof files: private bucket, 5 MB, JPG / PNG / PDF
-- =============================================================================================
select tests.expect_text($$select public::text || ' ' || file_size_limit || ' ' || array_to_string(allowed_mime_types, ',')
  from storage.buckets where id = 'payment-proofs'$$, 'false 5242880 image/jpeg,image/png,application/pdf',
  'payment-proofs is private, 5 MB, JPG/PNG/PDF only');

-- A fresh open invoice for Carla, to try files against.
select tests.act(:'treasurer_a');
insert into tests.ids select 'inv_carla3', (membership.issue_invoice(:'org_a', :'carla', 20000, current_date + 14,
  date '2053-01-01', date '2053-12-31') ->> 'id')::uuid;
insert into tests.ids select 'inv_ana3', (membership.issue_invoice(:'org_a', :'ana', 20000, current_date + 14,
  date '2053-01-01', date '2053-12-31') ->> 'id')::uuid;
select tests.act(:'ana_user');
select tests.expect_hint(format($$select membership.submit_payment(tests.id('inv_ana3'), 'gcash', 'GC-ANA-W001', %L)$$,
  :'org_a' || '/' || :'ana' || '/ana-webp.webp'), '22023', 'invalid_proof_type', 'a WebP proof is refused');
select tests.expect_hint(format($$select membership.submit_payment(tests.id('inv_ana3'), 'gcash', 'GC-ANA-B001', %L)$$,
  :'org_a' || '/' || :'ana' || '/ana-big.png'), '22023', 'invalid_proof_type', 'a proof over 5 MB is refused');
select tests.expect_hint(format($$select membership.submit_payment(tests.id('inv_ana3'), 'gcash', 'GC-ANA-M001', %L)$$,
  :'org_a' || '/' || :'ana' || '/missing.png'), '22023', 'invalid_proof', 'a proof that was never uploaded is refused');

-- =============================================================================================
-- 4. Reference numbers: once per org, whatever the method
-- =============================================================================================
select tests.expect_hint(format($$select membership.submit_payment(tests.id('inv_ana3'), 'gcash', 'gc-ana-0001', %L)$$,
  :'org_a' || '/' || :'ana' || '/ana-5mb.jpg'), '23505', 'reference_used',
  'a confirmed GCash reference cannot be sent again (any case or spacing)');
select tests.expect_hint(format($$select membership.submit_payment(tests.id('inv_ana3'), 'bank', 'GC-ANA-0001', %L)$$,
  :'org_a' || '/' || :'ana' || '/ana-5mb.jpg'), '23505', 'reference_used',
  'a GCash reference cannot be reused as a bank transfer');
select tests.expect_hint(format($$select membership.submit_payment(tests.id('inv_ana3'), 'gcash', 'BANK-CARLA-01', %L)$$,
  :'org_a' || '/' || :'ana' || '/ana-5mb.jpg'), '23505', 'reference_used',
  'another member''s pending reference in the org is refused');
reset role;
select tests.expect_count($$select count(*) from membership.payments where invoice_id = tests.id('inv_ana3')$$, 0,
  'no payment was written by the refused attempts');
select tests.expect_error($$insert into membership.payments (org_id, invoice_id, amount_centavos, method, reference_no, status)
  values ('a0000000-0000-4000-8000-000000000001', tests.id('inv_ana3'), 20000, 'bank', 'GC-ANA-0001', 'pending')$$, '23505',
  'the unique index refuses a reused reference under another method too');

select tests.act(:'ana_user');
select tests.expect_count(format($$select count(*) from (select membership.submit_payment(tests.id('inv_ana3'), 'gcash', 'GC-ANA-0003', %L)) s$$,
  :'org_a' || '/' || :'ana' || '/ana-5mb.jpg'), 1, 'a new reference and a 5 MB JPG are accepted');
select tests.act(:'owner_b');
insert into tests.ids select 'inv_ben3', (membership.issue_invoice(:'org_b', :'ben', 15000, current_date + 14,
  date '2050-03-01', date '2050-03-31') ->> 'id')::uuid;
select tests.act(:'ben_user');
select tests.expect_count(format($$select count(*) from (select membership.submit_payment(tests.id('inv_ben3'), 'bank', 'GC-ANA-0001', %L)) s$$,
  :'org_b' || '/' || :'ben' || '/ben-1.png'), 1, 'another org may use the same reference number');

-- A rejected payment frees its reference.
select tests.act(:'treasurer_a');
select membership.reject_payment(tests.id('pay_carla'), 'Screenshot is unreadable') \g /dev/null
select tests.act(:'carla_user');
select tests.expect_count(format($$select count(*) from (select membership.submit_payment(tests.id('inv_carla'), 'bank', 'BANK-CARLA-01', %L)) s$$,
  :'org_a' || '/' || :'carla' || '/carla-1.jpg'), 1, 'after a rejection the member may send the same reference again');
reset role;
select id as pay_carla_retry from membership.payments
where invoice_id = (select id from tests.ids where key = 'inv_carla') and status = 'pending' \gset
insert into tests.ids values ('pay_carla_retry', :'pay_carla_retry');

-- =============================================================================================
-- 5. A treasurer manages finance rows only in their org
-- =============================================================================================
select tests.act(:'treasurer_a');
select tests.expect_count($$select count(*) from membership.invoices where org_id = 'a0000000-0000-4000-8000-000000000002'$$, 0,
  'Org A''s treasurer sees no Org B invoices');
select tests.expect_count($$select count(*) from membership.payments where org_id = 'a0000000-0000-4000-8000-000000000002'$$, 0,
  'Org A''s treasurer sees no Org B payments');
select tests.expect_count($$select count(*) from membership.receipts where org_id = 'a0000000-0000-4000-8000-000000000002'$$, 0,
  'Org A''s treasurer sees no Org B receipts');
select tests.expect_count($$select count(*) from membership.invoices where id in (tests.id('inv_ana'), tests.id('inv_carla'))$$, 2,
  'Org A''s treasurer sees Org A invoices of every member');
select tests.expect_error(format($$select membership.issue_invoice(%L, %L, 100, current_date, date '2060-01-01', null)$$,
  :'org_b', :'ben'), '42501', 'Org A''s treasurer cannot issue in Org B');
select tests.expect_hint(format($$select membership.issue_invoice(%L, %L, 100, current_date, date '2060-01-01', null)$$,
  :'org_a', :'ben'), 'P0002', 'member_not_found', 'Org A''s treasurer cannot invoice an Org B member under Org A');
select tests.expect_hint($$select membership.confirm_payment(tests.id('pay_ben2'))$$, 'P0002', 'payment_not_found',
  'Org A''s treasurer cannot confirm an Org B payment');
select tests.expect_hint($$select membership.reject_payment(tests.id('pay_ben2'), 'Not ours')$$, 'P0002', 'payment_not_found',
  'Org A''s treasurer cannot reject an Org B payment');
select tests.expect_hint($$select membership.waive_invoice(tests.id('inv_ben3'), 'Not ours')$$, 'P0002', 'invoice_not_found',
  'Org A''s treasurer cannot waive an Org B invoice');
select tests.expect_rows($$update membership.invoices set status = 'void' where id = tests.id('inv_ben3')$$, 0,
  'Org A''s treasurer cannot void an Org B invoice');
select tests.expect_rows($$delete from membership.invoices where id = tests.id('inv_ben3')$$, 0,
  'Org A''s treasurer cannot delete an Org B invoice');
select tests.expect_error($$insert into membership.invoices (org_id, member_id, invoice_no, amount_centavos, due_on, status)
  values ('a0000000-0000-4000-8000-000000000002', tests.id('ben'), 'INV-X0001', 100, current_date, 'open')$$, '42501',
  'Org A''s treasurer cannot insert an Org B invoice');
select tests.expect_error($$insert into membership.payments (org_id, invoice_id, amount_centavos, method, status)
  values ('a0000000-0000-4000-8000-000000000002', tests.id('inv_ben3'), 100, 'cash', 'pending')$$, '42501',
  'Org A''s treasurer cannot insert an Org B payment');
select tests.expect_error($$insert into membership.payments (org_id, invoice_id, amount_centavos, method, status)
  values ('a0000000-0000-4000-8000-000000000001', tests.id('inv_ben3'), 100, 'cash', 'pending')$$, '23503',
  'an Org A payment cannot point at an Org B invoice');
-- ... and does manage its own org.
select tests.expect_rows($$update membership.invoices set status = 'void' where id = tests.id('inv_carla3')$$, 1,
  'Org A''s treasurer voids an open Org A invoice');
select tests.expect_count($$select count(*) from (select membership.reject_payment(tests.id('pay_carla_retry'), 'Wrong amount on screenshot')) s$$, 1,
  'Org A''s treasurer rejects an Org A payment');
select tests.expect_count($$select count(*) from (select membership.waive_invoice(tests.id('inv_carla'), 'Board approved hardship waiver')) s$$, 1,
  'Org A''s treasurer waives an Org A invoice');
reset role;
select tests.expect_text($$select status from membership.invoices where id = tests.id('inv_ben3')$$, 'open',
  'Org B''s invoice is untouched');
select tests.expect_text($$select status from membership.payments where id = tests.id('pay_ben2')$$, 'pending',
  'Org B''s payment is untouched');

-- =============================================================================================
-- 6. A platform admin reads every org's finance rows but cannot write
-- =============================================================================================
select tests.act(:'padmin');
select tests.expect_count($$select count(*) from membership.invoices where id in (tests.id('inv_ana'), tests.id('inv_ben'))$$, 2,
  'platform admin reads invoices of both orgs');
select tests.expect_count($$select count(*) from membership.payments where id in (tests.id('pay_ana'), tests.id('pay_ben'))$$, 2,
  'platform admin reads payments of both orgs');
select tests.expect_count($$select count(*) from membership.receipts where id in (tests.id('rcpt_ana'), tests.id('rcpt_ben'))$$, 2,
  'platform admin reads receipts of both orgs');
select tests.expect_error(format($$select membership.issue_invoice(%L, %L, 100, current_date, date '2060-01-01', null)$$,
  :'org_a', :'ana'), '42501', 'platform admin cannot issue an invoice');
select tests.expect_hint($$select membership.confirm_payment(tests.id('pay_ben2'))$$, 'P0002', 'payment_not_found',
  'platform admin cannot confirm');
select tests.expect_hint($$select membership.reject_payment(tests.id('pay_ben2'), 'Support check')$$, 'P0002', 'payment_not_found',
  'platform admin cannot reject');
select tests.expect_hint($$select membership.waive_invoice(tests.id('inv_ben3'), 'Support check')$$, 'P0002', 'invoice_not_found',
  'platform admin cannot waive');
select tests.expect_rows($$update membership.invoices set amount_centavos = 1 where id in (tests.id('inv_ana_open'), tests.id('inv_ben3'))$$, 0,
  'platform admin cannot update invoices');
select tests.expect_rows($$delete from membership.invoices where id in (tests.id('inv_ana_open'), tests.id('inv_ben3'))$$, 0,
  'platform admin cannot delete invoices');
select tests.expect_rows($$update membership.payments set amount_centavos = 1 where id = tests.id('pay_ben2')$$, 0,
  'platform admin cannot update payments');
select tests.expect_rows($$delete from membership.payments where id = tests.id('pay_ben2')$$, 0,
  'platform admin cannot delete payments');
select tests.expect_rows($$delete from membership.receipts where id in (tests.id('rcpt_ana'), tests.id('rcpt_ben'))$$, 0,
  'platform admin cannot delete receipts');
select tests.expect_error($$insert into membership.invoices (org_id, member_id, invoice_no, amount_centavos, due_on, status)
  values ('a0000000-0000-4000-8000-000000000001', tests.id('ana'), 'INV-PA001', 100, current_date, 'open')$$, '42501',
  'platform admin cannot insert an invoice');
select tests.expect_error($$insert into membership.payments (org_id, invoice_id, amount_centavos, method, status)
  values ('a0000000-0000-4000-8000-000000000002', tests.id('inv_ben3'), 100, 'cash', 'pending')$$, '42501',
  'platform admin cannot insert a payment');
select tests.expect_error($$insert into membership.receipts (org_id, payment_id, receipt_no)
  values ('a0000000-0000-4000-8000-000000000002', tests.id('pay_ben2'), 'OR-PA001')$$, '42501',
  'platform admin cannot insert a receipt');
select tests.expect_hint($$select membership.submit_payment(tests.id('inv_ben3'), 'gcash', 'GC-PA-0001', 'x/y/z.png')$$,
  'P0002', 'invoice_not_found', 'platform admin cannot submit a payment for a member');
reset role;
select tests.expect_count($$select count(*) from membership.invoices where id in (tests.id('inv_ana_open'), tests.id('inv_ben3'))
  and amount_centavos <> 1$$, 2, 'the invoices are unchanged');

-- =============================================================================================
-- 7. Confirming the same payment twice: one receipt, the membership extended once
-- =============================================================================================
select value as receipts_before from membership.org_counters where org_id = :'org_a' and name = 'receipt_no' \gset
select expires_on as ana_expires_before from membership.members where id = :'ana' \gset
select count(*) as ana_history_before from membership.member_status_history where member_id = :'ana' \gset

select tests.act(:'treasurer_a');
select membership.confirm_payment(tests.id('pay_ana_open')) ->> 'expires_on' as ana_expires_after \gset
select tests.expect_hint($$select membership.confirm_payment(tests.id('pay_ana_open'))$$, '55000', 'payment_not_pending',
  'a second confirm of the same payment is refused');
select tests.act(:'owner_a');
select tests.expect_hint($$select membership.confirm_payment(tests.id('pay_ana_open'))$$, '55000', 'payment_not_pending',
  'another officer confirming it again is refused too');
reset role;

select tests.expect_text(format('select (%L::date > %L::date)::text', :'ana_expires_after', :'ana_expires_before'), 'true',
  'the first confirm extended the membership');
select tests.expect_text($$select expires_on::text from membership.members where id = tests.id('ana')$$, :'ana_expires_after',
  'the membership was extended once (2051-12-31, not further)');
select tests.expect_count($$select count(*) from membership.receipts where payment_id = tests.id('pay_ana_open')$$, 1,
  'one receipt for the payment');
select tests.expect_count(format($$select value from membership.org_counters where org_id = %L and name = 'receipt_no'$$, :'org_a'),
  :'receipts_before'::bigint + 1, 'one receipt number used');
select tests.expect_count($$select count(*) from membership.outbox where template = 'payment.confirmed'
  and payload ->> 'invoice_no' = (select invoice_no from membership.invoices where id = tests.id('inv_ana_open'))$$, 1,
  'one confirmation email');
select tests.expect_count($$select count(*) from membership.audit_log where action = 'payment.confirm' and target_id = tests.id('pay_ana_open')$$, 1,
  'one audit row');
select tests.expect_count(format('select count(*) - %s from membership.member_status_history where member_id = %L',
  :'ana_history_before', :'ana'), 0, 'an active member gets no extra status history row');

-- =============================================================================================
-- 8. Expiry after a confirmed payment: yearly, monthly, lifetime
-- =============================================================================================
-- End to end: members without an account pay cash, recorded by the officer and confirmed.
insert into membership.members (org_id, email, full_name, level_id, status) values
  (:'org_a', 'yearly.expiry@example.com', 'Yearly Expiry', 'c0000000-0000-4000-8000-000000000011', 'pending_payment'),
  (:'org_a', 'lifetime.expiry@example.com', 'Lifetime Expiry', 'c0000000-0000-4000-8000-000000000014', 'pending_payment'),
  (:'org_b', 'monthly.expiry@example.com', 'Monthly Expiry', 'c0000000-0000-4000-8000-000000000021', 'pending_payment'),
  (:'org_b', 'annual.expiry@example.com', 'Annual Expiry', 'c0000000-0000-4000-8000-000000000022', 'pending_payment');
insert into tests.ids select 'm_' || split_part(email, '.', 1), id from membership.members
where email in ('yearly.expiry@example.com', 'lifetime.expiry@example.com', 'monthly.expiry@example.com', 'annual.expiry@example.com');

create function tests.pay_and_confirm(officer uuid, org uuid, member uuid, period_start date, period_end date)
returns jsonb language plpgsql as $$
declare
  v_invoice uuid;
  v_payment uuid;
begin
  perform tests.act(officer);
  v_invoice := (membership.issue_invoice(org, member, 50000, current_date + 14, period_start, period_end) ->> 'id')::uuid;
  insert into membership.payments (org_id, invoice_id, amount_centavos, method, status)
  values (org, v_invoice, 50000, 'cash', 'pending') returning id into v_payment;
  return membership.confirm_payment(v_payment);
end;
$$;
grant execute on function tests.pay_and_confirm(uuid, uuid, uuid, date, date) to authenticated;

select tests.expect_text(format($$select r ->> 'member_status' || ' ' || (r ->> 'expires_on') from
  tests.pay_and_confirm(%L, %L, tests.id('m_yearly'), current_date, null) r$$, :'treasurer_a', :'org_a'),
  'active ' || make_date(extract(year from current_date)::int, 12, 31),
  'yearly level, calendar-year org: active until 31 December');
select tests.expect_text(format($$select r ->> 'member_status' || ' ' || (r ->> 'expires_on') from
  tests.pay_and_confirm(%L, %L, tests.id('m_annual'), current_date, null) r$$, :'owner_b', :'org_b'),
  'active ' || (current_date + interval '1 year' - interval '1 day')::date,
  'yearly level, anniversary org: active for one year less a day');
select tests.expect_text(format($$select r ->> 'member_status' || ' ' || (r ->> 'expires_on') from
  tests.pay_and_confirm(%L, %L, tests.id('m_monthly'), current_date, null) r$$, :'owner_b', :'org_b'),
  'active ' || (current_date + interval '1 month' - interval '1 day')::date,
  'monthly level: active for one month less a day');
select tests.expect_text(format($$select r ->> 'member_status' || ' ' || coalesce(r ->> 'expires_on', 'none') from
  tests.pay_and_confirm(%L, %L, tests.id('m_monthly'), (current_date + interval '1 month')::date, null) r$$, :'owner_b', :'org_b'),
  'active ' || ((current_date + interval '1 month')::date + interval '1 month' - interval '1 day')::date,
  'monthly renewal: the expiry moves one month on');
select tests.expect_text(format($$select r ->> 'member_status' || ' ' || coalesce(r ->> 'expires_on', 'none') from
  tests.pay_and_confirm(%L, %L, tests.id('m_lifetime'), current_date, current_date + 364) r$$, :'treasurer_a', :'org_a'),
  'active none', 'lifetime level: no expiry, even with a period end on the invoice');
reset role;
select tests.expect_text($$select status || ' ' || coalesce(expires_on::text, 'none') from membership.members where id = tests.id('m_lifetime')$$,
  'active none', 'the lifetime member is stored without an expiry');

-- The pure rule, same cases as src/lib/domain/payments-expiry.test.ts.
select tests.expect_text($$select new_expires_on::text from membership.membership_after_payment(
  'active', '2024-01-15', '2027-01-14', '2027-01-15', null, 'year', 'anniversary', '2026-12-11')$$, '2028-01-14',
  'rule: yearly renewal moves the expiry one year on');
select tests.expect_text($$select new_expires_on::text from membership.membership_after_payment(
  'active', '2024-03-01', '2026-12-31', '2027-01-01', null, 'year', 'calendar', '2026-12-11')$$, '2027-12-31',
  'rule: calendar-year renewal ends on 31 December');
select tests.expect_text($$select new_expires_on::text from membership.membership_after_payment(
  'pending_payment', null, null, '2028-02-29', null, 'year', 'anniversary', '2028-02-29')$$, '2029-02-27',
  'rule: a leap day start');
select tests.expect_text($$select new_expires_on::text from membership.membership_after_payment(
  'active', '2026-10-01', '2026-12-31', '2027-01-01', null, 'month', 'anniversary', '2026-12-11')$$, '2027-01-31',
  'rule: monthly renewal moves the expiry one month on');
select tests.expect_text($$select new_expires_on::text from membership.membership_after_payment(
  'pending_payment', null, null, '2027-01-31', null, 'month', 'anniversary', '2027-01-31')$$, '2027-02-27',
  'rule: a monthly start on the 31st');
select tests.expect_text($$select new_status || ' ' || coalesce(new_expires_on::text, 'none') from membership.membership_after_payment(
  'pending_payment', null, null, '2026-12-11', '2027-12-10', 'lifetime', 'anniversary', '2026-12-11')$$, 'active none',
  'rule: lifetime with a period end gets no expiry');
select tests.expect_text($$select new_status || ' ' || coalesce(new_expires_on::text, 'none') from membership.membership_after_payment(
  'lapsed', '2020-01-01', '2025-12-31', '2026-12-11', null, 'lifetime', 'anniversary', '2026-12-11')$$, 'active none',
  'rule: moving to a lifetime level clears the old expiry');
select tests.expect_text($$select new_expires_on::text from membership.membership_after_payment(
  'active', '2024-01-15', '2028-01-14', '2027-01-15', null, 'year', 'anniversary', '2026-12-11')$$, '2028-01-14',
  'rule: the same period applied again does not move the expiry');

rollback;
