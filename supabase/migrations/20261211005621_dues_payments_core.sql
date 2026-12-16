-- MEM-06-1: Dues & payments, Core.
--
-- The invoices, payments and receipts tables already exist (20261207010000_data_foundation.sql,
-- one-live-invoice index in 20261207020000_foundation_fixes.sql). This migration adds the two
-- write paths the screens use:
--   1. membership.issue_invoice(): owners, admins and treasurers issue an invoice to a member of
--      their org. The number comes from the org's invoice_no counter (same counter as
--      next_number()) in the same transaction as the insert, so a refused invoice uses no number.
--      A second open/paid invoice for the same member and period_start is refused (23505, hint
--      duplicate_period) before the unique index is hit; the index stays the race backstop.
--   2. membership.submit_payment(): a member submits a pending GCash or bank-transfer payment for
--      their own open invoice with a reference number and the proof they uploaded to
--      payment-proofs/<org_id>/<member_id>/<file>. The amount is the invoice amount (never client
--      input); the invoice stays open until an officer confirms (MEM-06-2).
-- Members no longer insert payments directly (the old payments_insert_own_pending policy let a
-- member pick any amount and proof path); they go through submit_payment(). Officers keep
-- payments_insert_finance.
-- New index: at most one pending payment per invoice.
--
-- Never edit this file after it is merged; add a new migration instead.

-- =============================================================================================
-- 1. payments: one pending proof per invoice; members insert only through submit_payment()
-- =============================================================================================
create unique index payments_one_pending_per_invoice
  on membership.payments (org_id, invoice_id)
  where status = 'pending';

comment on index membership.payments_one_pending_per_invoice is
  'At most one pending (unreviewed) payment per invoice. A rejected payment lets the member submit again.';

drop policy if exists "payments_insert_own_pending" on membership.payments;

-- =============================================================================================
-- 2. issue_invoice()
-- =============================================================================================
create or replace function membership.issue_invoice(
  org uuid,
  member uuid,
  amount_centavos integer,
  due_on date,
  period_start date,
  period_end date default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_member_status text;
  v_existing text;
  v_invoice_no text;
  v_id uuid;
begin
  if org is null or not membership.has_org_role(org, array['owner', 'admin', 'treasurer']) then
    raise exception 'only owners, admins and treasurers of this organization can issue invoices'
      using errcode = '42501';
  end if;

  if issue_invoice.amount_centavos is null
     or issue_invoice.amount_centavos <= 0
     or issue_invoice.amount_centavos > 100000000 then
    raise exception 'amount must be between 1 centavo and 1,000,000 pesos'
      using errcode = '22023', hint = 'invalid_amount';
  end if;
  if issue_invoice.due_on is null then
    raise exception 'due date is required' using errcode = '22023', hint = 'invalid_due_on';
  end if;
  if issue_invoice.period_start is null then
    raise exception 'period start is required' using errcode = '22023', hint = 'invalid_period';
  end if;
  if issue_invoice.period_end is not null and issue_invoice.period_end < issue_invoice.period_start then
    raise exception 'period end is before period start' using errcode = '22023', hint = 'invalid_period';
  end if;

  -- Lock the member row: two officers issuing for the same member queue up here.
  select m.status into v_member_status
  from membership.members m
  where m.org_id = org and m.id = member
  for update;

  if not found then
    raise exception 'member not found in this organization' using errcode = 'P0002', hint = 'member_not_found';
  end if;
  if v_member_status in ('applied', 'rejected', 'archived') then
    raise exception 'a % member cannot be invoiced', v_member_status
      using errcode = '22023', hint = 'member_not_billable';
  end if;

  select i.invoice_no into v_existing
  from membership.invoices i
  where i.org_id = org
    and i.member_id = member
    and i.period_start = issue_invoice.period_start
    and i.status in ('open', 'paid')
  limit 1;

  if v_existing is not null then
    raise exception 'this member already has invoice % for this period', v_existing
      using errcode = '23505', hint = 'duplicate_period', detail = v_existing;
  end if;

  v_invoice_no := 'INV-' || lpad(membership.allocate_number(org, 'invoice_no')::text, 5, '0');

  begin
    insert into membership.invoices
      (org_id, member_id, invoice_no, amount_centavos, due_on, period_start, period_end, status)
    values
      (org, member, v_invoice_no, issue_invoice.amount_centavos, issue_invoice.due_on,
       issue_invoice.period_start, issue_invoice.period_end, 'open')
    returning id into v_id;
  exception when unique_violation then
    raise exception 'this member already has an invoice for this period'
      using errcode = '23505', hint = 'duplicate_period';
  end;

  perform membership.log_audit(
    org, 'invoice.issue', 'invoices', v_id, null,
    jsonb_build_object(
      'invoice_no', v_invoice_no,
      'member_id', member,
      'amount_centavos', issue_invoice.amount_centavos,
      'due_on', issue_invoice.due_on,
      'period_start', issue_invoice.period_start,
      'period_end', issue_invoice.period_end
    )
  );

  return jsonb_build_object('id', v_id, 'invoice_no', v_invoice_no);
end;
$$;

revoke all on function membership.issue_invoice(uuid, uuid, integer, date, date, date) from public, anon;
grant execute on function membership.issue_invoice(uuid, uuid, integer, date, date, date) to authenticated, service_role;

comment on function membership.issue_invoice(uuid, uuid, integer, date, date, date) is
  'MEM-06-1. Owner/admin/treasurer: issue an open invoice numbered INV-00001.. from the org invoice_no counter. Refuses a second open/paid invoice for the same member and period_start (23505, hint duplicate_period). Returns {id, invoice_no}.';

-- =============================================================================================
-- 3. submit_payment()
-- =============================================================================================
create or replace function membership.submit_payment(
  invoice uuid,
  method text,
  reference_no text,
  proof_path text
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

  -- The proof must be a file the member uploaded for this org and member.
  v_parts := string_to_array(coalesce(submit_payment.proof_path, ''), '/');
  if array_length(v_parts, 1) is distinct from 3
     or v_parts[1] <> v_invoice.org_id::text
     or v_parts[2] <> v_invoice.member_id::text
     or v_parts[3] = ''
     or not exists (
       select 1 from storage.objects o
       where o.bucket_id = 'payment-proofs' and o.name = submit_payment.proof_path
     ) then
    raise exception 'proof file not found' using errcode = '22023', hint = 'invalid_proof';
  end if;

  if exists (
    select 1 from membership.payments p
    where p.org_id = v_invoice.org_id and p.invoice_id = v_invoice.id and p.status = 'pending'
  ) then
    raise exception 'a payment for invoice % is already waiting for review', v_invoice.invoice_no
      using errcode = '55000', hint = 'payment_pending';
  end if;

  begin
    insert into membership.payments
      (org_id, invoice_id, amount_centavos, method, reference_no, proof_path, status)
    values
      (v_invoice.org_id, v_invoice.id, v_invoice.amount_centavos, submit_payment.method, v_reference,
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
      'amount_centavos', v_invoice.amount_centavos,
      'method', submit_payment.method,
      'reference_no', v_reference
    )
  );

  return jsonb_build_object('id', v_id, 'status', 'pending', 'invoice_no', v_invoice.invoice_no);
end;
$$;

revoke all on function membership.submit_payment(uuid, text, text, text) from public, anon;
grant execute on function membership.submit_payment(uuid, text, text, text) to authenticated, service_role;

comment on function membership.submit_payment(uuid, text, text, text) is
  'MEM-06-1. Member: submit a pending gcash/bank payment for their own open invoice with a reference number and an uploaded proof (payment-proofs/<org_id>/<member_id>/<file>). Amount = invoice amount. The invoice stays open. Returns {id, status, invoice_no}.';
