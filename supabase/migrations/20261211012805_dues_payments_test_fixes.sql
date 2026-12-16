-- MEM-06-3: Dues & payments, Test. Small security and correctness fixes found while testing the
-- module (each has a check in supabase/tests/dues_payments_security.test.sql):
--   1. Proof files are JPG, PNG or PDF only, up to 5 MB. The payment-proofs bucket no longer
--      accepts WebP, and submit_payment() refuses a proof whose stored type or size is outside
--      those limits (the Storage API checks uploads; this also covers files uploaded before the
--      bucket was narrowed and any caller that skips the server action).
--   2. A reference number can be used once per org, whatever the method. Before, the unique index
--      was per (org, method), so a GCash reference already submitted could be sent again as a
--      "bank" payment. submit_payment() checks first (clear 23505 reference_used); the new index
--      is the race backstop. A rejected payment still frees its reference.
--   3. A lifetime level never gets an expiry from a payment. Before, a lifetime member who paid
--      (or was waived) an invoice that had a period end got that date as expires_on, so their
--      membership would end. Mirrors membershipAfterPayment() in src/lib/domain/payments.ts.
--
-- Never edit this file after it is merged; add a new migration instead.

-- =============================================================================================
-- 1. payment-proofs: JPG, PNG or PDF, 5 MB
-- =============================================================================================
update storage.buckets
  set allowed_mime_types = array['image/jpeg', 'image/png', 'application/pdf'],
      file_size_limit = 5242880,
      public = false
  where id = 'payment-proofs';

-- =============================================================================================
-- 2. One reference number per org, whatever the method
-- =============================================================================================
drop index if exists membership.payments_org_reference_key;
create unique index payments_org_reference_any_method_key
  on membership.payments (org_id, reference_no)
  where reference_no is not null and status <> 'rejected';

comment on index membership.payments_org_reference_any_method_key is
  'MEM-06-3. A GCash or bank reference number is used by at most one live (pending or confirmed) payment per org, whatever the method. Rejected payments free it.';

-- =============================================================================================
-- 3. submit_payment(): same as 20261211005621_dues_payments_core.sql plus the reference check
--    across methods and the proof type/size check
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
  v_metadata jsonb;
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
  -- Storage fills metadata (mimetype, size) on upload; refuse anything outside the limits.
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
  'MEM-06-1 (MEM-06-3 fixes). Member: submit a pending gcash/bank payment for their own open invoice with a reference number not used by another live payment in the org (any method) and an uploaded JPG/PNG/PDF proof of at most 5 MB (payment-proofs/<org_id>/<member_id>/<file>). Amount = invoice amount. The invoice stays open. Returns {id, status, invoice_no}.';

-- =============================================================================================
-- 4. membership_after_payment(): lifetime levels never expire
-- =============================================================================================
create or replace function membership.membership_after_payment(
  status text,
  joined_on date,
  expires_on date,
  period_start date,
  period_end date,
  level_period text,
  membership_year text,
  today date,
  out new_status text,
  out new_joined_on date,
  out new_expires_on date
)
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_start date := coalesce(period_start, today);
  v_end date;
begin
  new_status := status;
  new_joined_on := joined_on;
  new_expires_on := expires_on;

  if status is null or status not in ('pending_payment', 'active', 'grace', 'lapsed', 'suspended') then
    return;
  end if;

  -- MEM-06-3: a lifetime level has no expiry, even when the invoice carries a period end.
  if level_period = 'lifetime' then
    new_expires_on := null;
  else
    v_end := coalesce(period_end, membership.renewal_period_end(v_start, level_period, membership_year));
    if v_end is not null then
      new_expires_on := case when expires_on is null or v_end > expires_on then v_end else expires_on end;
    end if;
  end if;

  if new_joined_on is null then
    new_joined_on := least(today, v_start);
  end if;
  -- Never break members_dates_order (an old invoice for a member who joined later).
  if new_expires_on is not null and new_expires_on < new_joined_on then
    new_expires_on := expires_on;
  end if;

  if status in ('pending_payment', 'grace', 'lapsed')
     and (new_expires_on is null or new_expires_on >= today) then
    new_status := 'active';
  end if;
end;
$$;

revoke all on function membership.membership_after_payment(text, date, date, date, date, text, text, date) from public;
grant execute on function membership.membership_after_payment(text, date, date, date, date, text, text, date)
  to authenticated, service_role;

comment on function membership.membership_after_payment(text, date, date, date, date, text, text, date) is
  'MEM-06-2 (MEM-06-3: lifetime levels never get an expiry). Pure rule: member status, joined_on and expires_on after a paid or waived invoice. Mirrors membershipAfterPayment() in src/lib/domain/payments.ts.';
