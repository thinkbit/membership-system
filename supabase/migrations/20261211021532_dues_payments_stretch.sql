-- MEM-06-5: Dues & payments, Stretch. Partial payments and the payments report.
--
-- Builds on 20261211005621_dues_payments_core.sql, 20261211010808_dues_payments_complete.sql and
-- 20261211012805_dues_payments_test_fixes.sql:
--   1. Partial payments. An invoice's balance = amount - the sum of its confirmed payments.
--      * submit_payment() takes an optional amount (default: the whole balance) and refuses an
--        amount above the balance (22023, hint amount_exceeds_balance, detail = balance in
--        centavos) or below ₱0.01 (22023 invalid_amount).
--      * A trigger refuses any new pending payment above the balance (also officer-recorded ones).
--      * confirm_payment() refuses a payment above the balance; otherwise it confirms it and issues
--        a receipt. The invoice becomes paid (and the member is activated / extended, once) only
--        when the confirmed payments reach the invoice amount; before that it stays open with the
--        remaining balance.
--      * API users cannot void an invoice that has confirmed payments (waive the rest instead) or
--        lower an open invoice's amount below what was already paid.
--   2. payments_report(org, from_date, to_date): one row per invoice whose period starts in the
--      chosen range (due date when it has no period), with the confirmed amount paid. The app
--      splits each invoice into collected / outstanding / waived (src/lib/domain/payments-report.ts).
--
-- Never edit this file after it is merged; add a new migration instead.

-- =============================================================================================
-- 0. Helper: confirmed amount paid on an invoice
-- =============================================================================================
create or replace function membership.invoice_paid_centavos(org uuid, invoice uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(p.amount_centavos), 0)::bigint
  from membership.payments p
  where p.org_id = invoice_paid_centavos.org
    and p.invoice_id = invoice_paid_centavos.invoice
    and p.status = 'confirmed';
$$;

revoke all on function membership.invoice_paid_centavos(uuid, uuid) from public, anon, authenticated;

comment on function membership.invoice_paid_centavos(uuid, uuid) is
  'Internal (MEM-06-5). Sum of the confirmed payments of an invoice, in centavos.';

-- =============================================================================================
-- 1. Pending payments cannot exceed the balance (members through submit_payment(), officers
--    inserting directly)
-- =============================================================================================
create or replace function membership.payments_guard_balance()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_amount integer;
  v_balance bigint;
begin
  if new.status <> 'pending' then
    return new;
  end if;
  select i.amount_centavos into v_amount
  from membership.invoices i where i.org_id = new.org_id and i.id = new.invoice_id;
  if v_amount is null then
    return new; -- the foreign key reports the missing invoice
  end if;
  v_balance := v_amount - membership.invoice_paid_centavos(new.org_id, new.invoice_id);
  if new.amount_centavos > v_balance then
    raise exception 'the payment is more than the balance of %', v_balance
      using errcode = '22023', hint = 'amount_exceeds_balance', detail = v_balance::text;
  end if;
  return new;
end;
$$;

revoke all on function membership.payments_guard_balance() from public, anon, authenticated;

drop trigger if exists payments_guard_balance on membership.payments;
create trigger payments_guard_balance
  before insert on membership.payments
  for each row execute function membership.payments_guard_balance();

-- =============================================================================================
-- 2. Invoices with confirmed payments: no void, no amount below what was paid (API users)
-- =============================================================================================
create or replace function membership.invoices_guard_partial()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_paid bigint;
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;
  if (new.status = 'void' and old.status <> 'void') or new.amount_centavos < old.amount_centavos then
    -- Officers can read their org's payments through RLS.
    select coalesce(sum(p.amount_centavos), 0) into v_paid
    from membership.payments p
    where p.org_id = old.org_id and p.invoice_id = old.id and p.status = 'confirmed';
    if new.status = 'void' and old.status <> 'void' and v_paid > 0 then
      raise exception 'invoice % has confirmed payments; waive the balance instead of voiding it', old.invoice_no
        using errcode = '55000', hint = 'invoice_has_payments';
    end if;
    if new.amount_centavos < v_paid then
      raise exception 'the amount cannot be less than the % already paid', v_paid
        using errcode = '22023', hint = 'amount_below_paid';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists invoices_guard_partial on membership.invoices;
create trigger invoices_guard_partial
  before update on membership.invoices
  for each row execute function membership.invoices_guard_partial();

-- =============================================================================================
-- 3. submit_payment(): optional amount, at most the balance. Same as
--    20261211012805_dues_payments_test_fixes.sql otherwise. The old 4-argument version is
--    replaced (calls without an amount still work through the default).
-- =============================================================================================
drop function if exists membership.submit_payment(uuid, text, text, text);

create or replace function membership.submit_payment(
  invoice uuid,
  method text,
  reference_no text,
  proof_path text,
  amount_centavos integer default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_invoice membership.invoices%rowtype;
  v_reference text;
  v_parts text[];
  v_metadata jsonb;
  v_balance bigint;
  v_amount bigint;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'sign in to submit a payment' using errcode = '42501';
  end if;

  if submit_payment.method is null or submit_payment.method not in ('gcash', 'bank') then
    raise exception 'method must be gcash or bank' using errcode = '22023', hint = 'invalid_method';
  end if;

  -- Same normalisation as normalizeReferenceNo() in src/lib/domain/invoices.ts.
  v_reference := upper(regexp_replace(coalesce(submit_payment.reference_no, ''), '\s', '', 'g'));
  if v_reference !~ '^[A-Z0-9-]{4,40}$' then
    raise exception 'reference number must be 4 to 40 letters, digits or dashes'
      using errcode = '22023', hint = 'invalid_reference';
  end if;

  -- Only the caller's own invoice (members.profile_id = caller); officers are not members here.
  select i.* into v_invoice
  from membership.invoices i
  join membership.members m on m.org_id = i.org_id and m.id = i.member_id
  where i.id = submit_payment.invoice
    and m.profile_id = v_uid
  for update of i;

  if not found then
    raise exception 'invoice not found' using errcode = 'P0002', hint = 'invoice_not_found';
  end if;
  if v_invoice.status <> 'open' then
    raise exception 'invoice % is %', v_invoice.invoice_no, v_invoice.status
      using errcode = '55000', hint = 'invoice_not_open';
  end if;

  -- MEM-06-5: the amount is the member's choice, from ₱0.01 up to the balance (default: all of it).
  v_balance := v_invoice.amount_centavos - membership.invoice_paid_centavos(v_invoice.org_id, v_invoice.id);
  v_amount := coalesce(submit_payment.amount_centavos, v_balance);
  if v_amount < 1 then
    raise exception 'the amount must be at least 0.01' using errcode = '22023', hint = 'invalid_amount';
  end if;
  if v_amount > v_balance then
    raise exception 'the payment is more than the balance of %', v_balance
      using errcode = '22023', hint = 'amount_exceeds_balance', detail = v_balance::text;
  end if;

  -- The proof must be a file the member uploaded for this org and member: JPG, PNG or PDF, 5 MB.
  v_parts := string_to_array(coalesce(submit_payment.proof_path, ''), '/');
  if array_length(v_parts, 1) is distinct from 3
     or v_parts[1] <> v_invoice.org_id::text
     or v_parts[2] <> v_invoice.member_id::text
     or v_parts[3] = '' then
    raise exception 'proof file not found' using errcode = '22023', hint = 'invalid_proof';
  end if;
  select o.metadata into v_metadata
  from storage.objects o
  where o.bucket_id = 'payment-proofs' and o.name = submit_payment.proof_path;
  if not found then
    raise exception 'proof file not found' using errcode = '22023', hint = 'invalid_proof';
  end if;
  if (v_metadata ? 'mimetype'
      and lower(v_metadata ->> 'mimetype') not in ('image/jpeg', 'image/png', 'application/pdf'))
     or (v_metadata ? 'size'
      and (jsonb_typeof(v_metadata -> 'size') <> 'number' or (v_metadata ->> 'size')::numeric > 5242880)) then
    raise exception 'proof must be a JPG, PNG or PDF of at most 5 MB'
      using errcode = '22023', hint = 'invalid_proof_type';
  end if;

  if exists (
    select 1 from membership.payments p
    where p.org_id = v_invoice.org_id and p.invoice_id = v_invoice.id and p.status = 'pending'
  ) then
    raise exception 'a payment for invoice % is already waiting for review', v_invoice.invoice_no
      using errcode = '55000', hint = 'payment_pending';
  end if;

  -- One live payment per reference number in the org, whatever the method.
  if exists (
    select 1 from membership.payments p
    where p.org_id = v_invoice.org_id and p.reference_no = v_reference and p.status <> 'rejected'
  ) then
    raise exception 'this reference number was already used' using errcode = '23505', hint = 'reference_used';
  end if;

  begin
    insert into membership.payments
      (org_id, invoice_id, amount_centavos, method, reference_no, proof_path, status)
    values
      (v_invoice.org_id, v_invoice.id, v_amount, submit_payment.method, v_reference,
       submit_payment.proof_path, 'pending')
    returning id into v_id;
  exception when unique_violation then
    if exists (
      select 1 from membership.payments p
      where p.org_id = v_invoice.org_id and p.invoice_id = v_invoice.id and p.status = 'pending'
    ) then
      raise exception 'a payment for this invoice is already waiting for review'
        using errcode = '55000', hint = 'payment_pending';
    end if;
    raise exception 'this reference number was already used'
      using errcode = '23505', hint = 'reference_used';
  end;

  perform membership.log_audit(
    v_invoice.org_id, 'payment.submit', 'payments', v_id, null,
    jsonb_build_object(
      'invoice_id', v_invoice.id,
      'invoice_no', v_invoice.invoice_no,
      'amount_centavos', v_amount,
      'balance_centavos', v_balance,
      'method', submit_payment.method,
      'reference_no', v_reference
    )
  );

  return jsonb_build_object(
    'id', v_id, 'status', 'pending', 'invoice_no', v_invoice.invoice_no,
    'amount_centavos', v_amount, 'balance_centavos', v_balance
  );
end;
$$;

revoke all on function membership.submit_payment(uuid, text, text, text, integer) from public, anon;
grant execute on function membership.submit_payment(uuid, text, text, text, integer) to authenticated, service_role;

comment on function membership.submit_payment(uuid, text, text, text, integer) is
  'MEM-06-1 (MEM-06-3 fixes, MEM-06-5 partial payments). Member: submit a pending gcash/bank payment for their own open invoice. amount_centavos defaults to the balance (invoice amount minus confirmed payments) and may not exceed it (22023 amount_exceeds_balance, detail = balance). Reference number unused in the org, proof JPG/PNG/PDF of at most 5 MB at payment-proofs/<org_id>/<member_id>/<file>. Returns {id, status, invoice_no, amount_centavos, balance_centavos}.';

-- =============================================================================================
-- 4. confirm_payment(): partial payments keep the invoice open; the last one marks it paid
-- =============================================================================================
create or replace function membership.confirm_payment(payment uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_org uuid;
  v_invoice_id uuid;
  v_invoice membership.invoices%rowtype;
  v_payment membership.payments%rowtype;
  v_member jsonb;
  v_member_row membership.members%rowtype;
  v_receipt_no text;
  v_receipt_id uuid;
  v_org_name text;
  v_paid_before bigint;
  v_paid bigint;
  v_balance bigint;
begin
  select p.org_id, p.invoice_id into v_org, v_invoice_id
  from membership.payments p where p.id = confirm_payment.payment;

  if v_uid is null or v_org is null
     or not membership.has_org_role(v_org, array['owner', 'admin', 'treasurer']) then
    -- Same answer for "not yours" and "does not exist".
    raise exception 'payment not found' using errcode = 'P0002', hint = 'payment_not_found';
  end if;

  -- Invoice first, then payment: the same order as submit_payment() and waive_invoice().
  select i.* into v_invoice from membership.invoices i
  where i.org_id = v_org and i.id = v_invoice_id for update;
  select p.* into v_payment from membership.payments p
  where p.org_id = v_org and p.id = confirm_payment.payment for update;

  if v_payment.status <> 'pending' then
    raise exception 'payment was already %', v_payment.status
      using errcode = '55000', hint = 'payment_not_pending', detail = v_payment.status;
  end if;
  if v_invoice.status <> 'open' then
    raise exception 'invoice % is %', v_invoice.invoice_no, v_invoice.status
      using errcode = '55000', hint = 'invoice_not_open', detail = v_invoice.status;
  end if;

  v_paid_before := membership.invoice_paid_centavos(v_org, v_invoice.id);
  if v_payment.amount_centavos > v_invoice.amount_centavos - v_paid_before then
    raise exception 'the payment is more than the balance of %', v_invoice.amount_centavos - v_paid_before
      using errcode = '22023', hint = 'amount_exceeds_balance',
            detail = (v_invoice.amount_centavos - v_paid_before)::text;
  end if;
  v_paid := v_paid_before + v_payment.amount_centavos;
  v_balance := v_invoice.amount_centavos - v_paid;

  update membership.payments p
    set status = 'confirmed', confirmed_by = v_uid, confirmed_at = now()
    where p.id = v_payment.id;

  if v_balance = 0 then
    -- Fully paid: mark paid and extend the membership (once: only this transition does it).
    update membership.invoices i set status = 'paid' where i.id = v_invoice.id;
    v_invoice.status := 'paid';
    v_member := membership.apply_invoice_to_membership(
      v_invoice, 'Payment confirmed for invoice ' || v_invoice.invoice_no
    );
  else
    -- Partly paid: the invoice stays open with the balance; the membership is not changed yet.
    select m.* into v_member_row from membership.members m
    where m.org_id = v_org and m.id = v_invoice.member_id;
    v_member := jsonb_build_object(
      'member_id', v_member_row.id,
      'email', v_member_row.email,
      'full_name', v_member_row.full_name,
      'member_no', v_member_row.member_no,
      'status_before', v_member_row.status,
      'status', v_member_row.status,
      'expires_on_before', v_member_row.expires_on,
      'expires_on', v_member_row.expires_on
    );
  end if;

  v_receipt_no := 'OR-' || lpad(membership.allocate_number(v_org, 'receipt_no')::text, 5, '0');
  insert into membership.receipts (org_id, payment_id, receipt_no)
  values (v_org, v_payment.id, v_receipt_no)
  returning id into v_receipt_id;

  select o.name into v_org_name from membership.organizations o where o.id = v_org;
  insert into membership.outbox (org_id, to_email, template, payload)
  values (v_org, v_member ->> 'email', 'payment.confirmed', jsonb_build_object(
    'org_name', v_org_name,
    'member_name', v_member ->> 'full_name',
    'member_no', v_member ->> 'member_no',
    'invoice_no', v_invoice.invoice_no,
    'receipt_no', v_receipt_no,
    'amount_centavos', v_payment.amount_centavos,
    'invoice_amount_centavos', v_invoice.amount_centavos,
    'paid_centavos', v_paid,
    'balance_centavos', v_balance,
    'invoice_status', v_invoice.status,
    'method', v_payment.method,
    'reference_no', v_payment.reference_no,
    'expires_on', v_member -> 'expires_on'
  ));

  perform membership.log_audit(
    v_org, 'payment.confirm', 'payments', v_payment.id,
    jsonb_build_object('status', 'pending', 'invoice_status', 'open', 'paid_centavos', v_paid_before,
      'member_status', v_member -> 'status_before', 'expires_on', v_member -> 'expires_on_before'),
    jsonb_build_object('status', 'confirmed', 'invoice_id', v_invoice.id, 'invoice_no', v_invoice.invoice_no,
      'invoice_status', v_invoice.status, 'receipt_no', v_receipt_no, 'amount_centavos', v_payment.amount_centavos,
      'paid_centavos', v_paid, 'balance_centavos', v_balance,
      'member_id', v_member -> 'member_id', 'member_status', v_member -> 'status',
      'expires_on', v_member -> 'expires_on')
  );

  return jsonb_build_object(
    'payment_id', v_payment.id,
    'invoice_id', v_invoice.id,
    'invoice_no', v_invoice.invoice_no,
    'invoice_status', v_invoice.status,
    'paid_centavos', v_paid,
    'balance_centavos', v_balance,
    'receipt_id', v_receipt_id,
    'receipt_no', v_receipt_no,
    'member_status', v_member -> 'status',
    'expires_on', v_member -> 'expires_on'
  );
end;
$$;

revoke all on function membership.confirm_payment(uuid) from public, anon;
grant execute on function membership.confirm_payment(uuid) to authenticated, service_role;

comment on function membership.confirm_payment(uuid) is
  'MEM-06-2 (MEM-06-5 partial payments). Owner/admin/treasurer: confirm a pending payment of at most the balance (22023 amount_exceeds_balance otherwise) and issue receipt OR-00001.. from the receipt_no counter. When confirmed payments reach the invoice amount the invoice becomes paid and the member is activated / extended; before that the invoice stays open. Queues a payment.confirmed email and audits. Returns {payment_id, invoice_id, invoice_no, invoice_status, paid_centavos, balance_centavos, receipt_id, receipt_no, member_status, expires_on}.';

-- =============================================================================================
-- 5. payments_report(): invoices of a period with the amount paid
-- =============================================================================================
create or replace function membership.payments_report(org uuid, from_date date, to_date date)
returns table (
  invoice_id uuid,
  invoice_no text,
  member_id uuid,
  member_name text,
  member_no text,
  status text,
  amount_centavos integer,
  paid_centavos bigint,
  period_start date,
  period_end date,
  due_on date
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if (select auth.uid()) is null
     or not (membership.has_org_role(payments_report.org, array['owner', 'admin', 'treasurer'])
             or (select membership.is_admin())) then
    raise exception 'only officers can see the payments report' using errcode = '42501';
  end if;
  if from_date is null or to_date is null or to_date < from_date or to_date - from_date > 1830 then
    raise exception 'choose a period of at most 5 years' using errcode = '22023', hint = 'invalid_period';
  end if;

  -- Runs as the caller, so RLS applies as well.
  return query
  select i.id, i.invoice_no, i.member_id, m.full_name, m.member_no, i.status, i.amount_centavos,
         coalesce((
           select sum(p.amount_centavos) from membership.payments p
           where p.org_id = i.org_id and p.invoice_id = i.id and p.status = 'confirmed'
         ), 0)::bigint,
         i.period_start, i.period_end, i.due_on
  from membership.invoices i
  join membership.members m on m.org_id = i.org_id and m.id = i.member_id
  where i.org_id = payments_report.org
    and coalesce(i.period_start, i.due_on) between from_date and to_date
  order by i.invoice_no;
end;
$$;

revoke all on function membership.payments_report(uuid, date, date) from public, anon;
grant execute on function membership.payments_report(uuid, date, date) to authenticated, service_role;

comment on function membership.payments_report(uuid, date, date) is
  'MEM-06-5. Owner/admin/treasurer or platform admin (42501 otherwise): every invoice of the org whose period starts between from_date and to_date (due date when there is no period), at most 5 years (22023 invalid_period), with the sum of its confirmed payments. Collected / outstanding / waived are worked out by paymentsReportAmounts() in src/lib/domain/payments-report.ts.';
