-- MEM-06-2: Dues & payments, Complete.
--
-- Builds on 20261211005621_dues_payments_core.sql (issue_invoice(), submit_payment()). Adds the
-- officer side of payments:
--   1. payments.rejected_reason: why a proof was not accepted (shown to the member).
--   2. membership.membership_after_payment(): pure rule for what a paid (or waived) invoice does to
--      the member: status (pending_payment / grace / lapsed -> active), joined_on and expires_on
--      (extended to the invoice's period end, never shortened). Mirrors membershipAfterPayment()
--      in src/lib/domain/payments.ts.
--   3. membership.confirm_payment(): owner/admin/treasurer confirms a pending payment: payment
--      confirmed (confirmed_by = caller, confirmed_at = now()), invoice paid, member activated /
--      extended, one receipt numbered OR-00001.. from the org's receipt_no counter, a queued
--      "payment.confirmed" outbox email and an audit row, all in one transaction.
--   4. membership.reject_payment(): rejects a pending payment with a reason. The invoice stays
--      open, so the member can upload a new proof.
--   5. membership.waive_invoice(): waives an open invoice with a reason (refused while a proof is
--      waiting for review). A waived period counts as covered, like a paid one, so the member is
--      activated / extended the same way (otherwise a waived renewal would still lapse them).
--   6. Officers no longer write payments, receipts or the paid/waived invoice states directly:
--      those go through the functions above so every paid invoice has a confirmed payment, a
--      receipt and an audit row. Officers may still insert a pending payment and void an open
--      invoice directly.
--
-- Never edit this file after it is merged; add a new migration instead.

-- =============================================================================================
-- 1. payments.rejected_reason
-- =============================================================================================
alter table membership.payments add column rejected_reason text;

alter table membership.payments add constraint payments_rejected_reason_length check (
  rejected_reason is null or char_length(btrim(rejected_reason)) between 1 and 500
);
alter table membership.payments add constraint payments_rejected_reason_only_rejected check (
  rejected_reason is null or status = 'rejected'
);

comment on column membership.payments.rejected_reason is
  'MEM-06-2. Why the officer rejected the proof (shown to the member). Set by reject_payment().';
comment on column membership.payments.confirmed_by is
  'Officer who reviewed the payment (confirmed or rejected), set by confirm_payment() / reject_payment().';

-- =============================================================================================
-- 2. Direct writes: payments, receipts and paid/waived invoices only through the functions
-- =============================================================================================
drop policy if exists "payments_update_finance" on membership.payments;
drop policy if exists "payments_delete_finance" on membership.payments;
drop policy if exists "receipts_insert_finance" on membership.receipts;
drop policy if exists "receipts_update_finance" on membership.receipts;
drop policy if exists "receipts_delete_finance" on membership.receipts;

-- Officers may still record a pending payment (reviewed with confirm_payment()).
drop policy if exists "payments_insert_finance" on membership.payments;
create policy "payments_insert_finance"
  on membership.payments for insert
  to authenticated
  with check (
    membership.has_org_role(org_id, array['owner', 'admin', 'treasurer'])
    and status = 'pending'
    and confirmed_by is null
    and confirmed_at is null
    and rejected_reason is null
  );

-- invoices: API users cannot set or leave the paid / waived states, nor edit the waiver reason.
-- Runs as the caller (not SECURITY DEFINER), so the SECURITY DEFINER functions below and the
-- service role, whose current_user is not anon/authenticated, are not restricted.
create or replace function membership.invoices_guard_settled()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  if new.status is distinct from old.status
     and (new.status in ('paid', 'waived') or old.status in ('paid', 'waived')) then
    raise exception 'confirm a payment or waive the invoice with confirm_payment() / waive_invoice()'
      using errcode = '42501';
  end if;
  if new.waived_reason is distinct from old.waived_reason then
    raise exception 'the waiver reason is set by waive_invoice()' using errcode = '42501';
  end if;
  if old.status in ('paid', 'waived')
     and (new.amount_centavos, new.member_id, new.period_start, new.period_end)
         is distinct from (old.amount_centavos, old.member_id, old.period_start, old.period_end) then
    raise exception 'a % invoice cannot be changed', old.status using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists invoices_guard_settled on membership.invoices;
create trigger invoices_guard_settled
  before update on membership.invoices
  for each row execute function membership.invoices_guard_settled();

-- =============================================================================================
-- 3. membership_after_payment(): the member after a paid or waived invoice (pure)
-- =============================================================================================
-- Rules (same as membershipAfterPayment() in src/lib/domain/payments.ts; keep both in sync):
--   * Only pending_payment, active, grace, lapsed and suspended members change; anyone else
--     (archived, ...) is returned unchanged.
--   * Period covered: the invoice's period_end; when it has none, one level period from the
--     invoice's period_start (or today) via renewal_period_end(). A lifetime level with no
--     period end means no expiry (expires_on null).
--   * expires_on = the later of the current expiry and the period end (never shortened).
--   * joined_on, when empty, = the earlier of today and the period start.
--   * pending_payment, grace and lapsed become active when the new expiry is today or later
--     (or there is none). Active stays active; suspended stays suspended (dates still extend).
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

  if level_period = 'lifetime' and period_end is null then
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
  'MEM-06-2. Pure rule: member status, joined_on and expires_on after a paid or waived invoice. Mirrors membershipAfterPayment() in src/lib/domain/payments.ts.';

-- Internal: apply a paid / waived invoice to its member. Locks the member row. Returns the result.
create or replace function membership.apply_invoice_to_membership(inv membership.invoices, reason text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_member membership.members%rowtype;
  v_level_period text;
  v_year text;
  v_today date := (now() at time zone 'Asia/Manila')::date;
  v_after record;
  v_member_no text;
begin
  select m.* into v_member
  from membership.members m
  where m.org_id = inv.org_id and m.id = inv.member_id
  for update;

  select l.period into v_level_period
  from membership.membership_levels l
  where l.org_id = v_member.org_id and l.id = v_member.level_id;
  select o.settings ->> 'membership_year' into v_year
  from membership.organizations o where o.id = inv.org_id;

  select * into v_after
  from membership.membership_after_payment(
    v_member.status, v_member.joined_on, v_member.expires_on,
    inv.period_start, inv.period_end, v_level_period, v_year, v_today
  );

  -- An active member needs a member number (members_member_no_required). Members approved
  -- through applications already have one; give one to any other pending_payment member.
  if v_after.new_status <> v_member.status and v_member.member_no is null then
    select membership.member_no_prefix(o.name) || '-'
           || lpad(membership.allocate_number(inv.org_id, 'member_no')::text, 5, '0')
      into v_member_no
    from membership.organizations o where o.id = inv.org_id;
  end if;

  if (v_after.new_status, v_after.new_joined_on, v_after.new_expires_on)
     is distinct from (v_member.status, v_member.joined_on, v_member.expires_on) then
    perform set_config('membership.status_reason', reason, true);
    update membership.members m
      set status = v_after.new_status, joined_on = v_after.new_joined_on, expires_on = v_after.new_expires_on,
          member_no = coalesce(m.member_no, v_member_no)
      where m.org_id = v_member.org_id and m.id = v_member.id;
    perform set_config('membership.status_reason', '', true);
  end if;

  return jsonb_build_object(
    'member_id', v_member.id,
    'email', v_member.email,
    'full_name', v_member.full_name,
    'member_no', coalesce(v_member.member_no, v_member_no),
    'status_before', v_member.status,
    'status', v_after.new_status,
    'expires_on_before', v_member.expires_on,
    'expires_on', v_after.new_expires_on
  );
end;
$$;

revoke all on function membership.apply_invoice_to_membership(membership.invoices, text) from public, anon, authenticated;

comment on function membership.apply_invoice_to_membership(membership.invoices, text) is
  'Internal (MEM-06-2). Activates / extends the member of a paid or waived invoice using membership_after_payment().';

-- =============================================================================================
-- 4. confirm_payment()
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
  v_receipt_no text;
  v_receipt_id uuid;
  v_org_name text;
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

  update membership.payments p
    set status = 'confirmed', confirmed_by = v_uid, confirmed_at = now()
    where p.id = v_payment.id;
  update membership.invoices i set status = 'paid' where i.id = v_invoice.id;
  v_invoice.status := 'paid';

  v_member := membership.apply_invoice_to_membership(
    v_invoice, 'Payment confirmed for invoice ' || v_invoice.invoice_no
  );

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
    'method', v_payment.method,
    'reference_no', v_payment.reference_no,
    'expires_on', v_member -> 'expires_on'
  ));

  perform membership.log_audit(
    v_org, 'payment.confirm', 'payments', v_payment.id,
    jsonb_build_object('status', 'pending', 'invoice_status', 'open',
      'member_status', v_member -> 'status_before', 'expires_on', v_member -> 'expires_on_before'),
    jsonb_build_object('status', 'confirmed', 'invoice_id', v_invoice.id, 'invoice_no', v_invoice.invoice_no,
      'invoice_status', 'paid', 'receipt_no', v_receipt_no, 'amount_centavos', v_payment.amount_centavos,
      'member_id', v_member -> 'member_id', 'member_status', v_member -> 'status',
      'expires_on', v_member -> 'expires_on')
  );

  return jsonb_build_object(
    'payment_id', v_payment.id,
    'invoice_id', v_invoice.id,
    'invoice_no', v_invoice.invoice_no,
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
  'MEM-06-2. Owner/admin/treasurer: confirm a pending payment. Marks the invoice paid, activates / extends the member, issues receipt OR-00001.. from the receipt_no counter, queues a payment.confirmed email and audits. Returns {payment_id, invoice_id, invoice_no, receipt_id, receipt_no, member_status, expires_on}.';

-- =============================================================================================
-- 5. reject_payment()
-- =============================================================================================
create or replace function membership.reject_payment(payment uuid, reason text)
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
  v_reason text := btrim(coalesce(reject_payment.reason, ''));
  v_member membership.members%rowtype;
  v_org_name text;
begin
  select p.org_id, p.invoice_id into v_org, v_invoice_id
  from membership.payments p where p.id = reject_payment.payment;

  if v_uid is null or v_org is null
     or not membership.has_org_role(v_org, array['owner', 'admin', 'treasurer']) then
    raise exception 'payment not found' using errcode = 'P0002', hint = 'payment_not_found';
  end if;
  if char_length(v_reason) < 3 or char_length(v_reason) > 500 then
    raise exception 'a reason of 3 to 500 characters is required' using errcode = '22023', hint = 'invalid_reason';
  end if;

  select i.* into v_invoice from membership.invoices i
  where i.org_id = v_org and i.id = v_invoice_id for update;
  select p.* into v_payment from membership.payments p
  where p.org_id = v_org and p.id = reject_payment.payment for update;

  if v_payment.status <> 'pending' then
    raise exception 'payment was already %', v_payment.status
      using errcode = '55000', hint = 'payment_not_pending', detail = v_payment.status;
  end if;

  update membership.payments p
    set status = 'rejected', confirmed_by = v_uid, confirmed_at = now(), rejected_reason = v_reason
    where p.id = v_payment.id;

  select m.* into v_member from membership.members m
  where m.org_id = v_org and m.id = v_invoice.member_id;
  select o.name into v_org_name from membership.organizations o where o.id = v_org;
  insert into membership.outbox (org_id, to_email, template, payload)
  values (v_org, v_member.email, 'payment.rejected', jsonb_build_object(
    'org_name', v_org_name,
    'member_name', v_member.full_name,
    'invoice_no', v_invoice.invoice_no,
    'amount_centavos', v_payment.amount_centavos,
    'method', v_payment.method,
    'reference_no', v_payment.reference_no,
    'reason', v_reason
  ));

  perform membership.log_audit(
    v_org, 'payment.reject', 'payments', v_payment.id,
    jsonb_build_object('status', 'pending'),
    jsonb_build_object('status', 'rejected', 'invoice_id', v_invoice.id, 'invoice_no', v_invoice.invoice_no,
      'reason', v_reason)
  );

  return jsonb_build_object(
    'payment_id', v_payment.id,
    'invoice_id', v_invoice.id,
    'invoice_no', v_invoice.invoice_no,
    'invoice_status', v_invoice.status
  );
end;
$$;

revoke all on function membership.reject_payment(uuid, text) from public, anon;
grant execute on function membership.reject_payment(uuid, text) to authenticated, service_role;

comment on function membership.reject_payment(uuid, text) is
  'MEM-06-2. Owner/admin/treasurer: reject a pending payment with a reason (3-500 characters). The invoice stays open so the member can send a new proof. Queues a payment.rejected email and audits.';

-- =============================================================================================
-- 6. waive_invoice()
-- =============================================================================================
create or replace function membership.waive_invoice(invoice uuid, reason text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_org uuid;
  v_invoice membership.invoices%rowtype;
  v_reason text := btrim(coalesce(waive_invoice.reason, ''));
  v_member jsonb;
begin
  select i.org_id into v_org from membership.invoices i where i.id = waive_invoice.invoice;

  if v_uid is null or v_org is null
     or not membership.has_org_role(v_org, array['owner', 'admin', 'treasurer']) then
    raise exception 'invoice not found' using errcode = 'P0002', hint = 'invoice_not_found';
  end if;
  if char_length(v_reason) < 3 or char_length(v_reason) > 500 then
    raise exception 'a reason of 3 to 500 characters is required' using errcode = '22023', hint = 'invalid_reason';
  end if;

  select i.* into v_invoice from membership.invoices i
  where i.org_id = v_org and i.id = waive_invoice.invoice for update;

  if v_invoice.status <> 'open' then
    raise exception 'invoice % is %', v_invoice.invoice_no, v_invoice.status
      using errcode = '55000', hint = 'invoice_not_open', detail = v_invoice.status;
  end if;
  if exists (
    select 1 from membership.payments p
    where p.org_id = v_org and p.invoice_id = v_invoice.id and p.status = 'pending'
  ) then
    raise exception 'invoice % has a payment waiting for review', v_invoice.invoice_no
      using errcode = '55000', hint = 'payment_pending';
  end if;

  update membership.invoices i set status = 'waived', waived_reason = v_reason where i.id = v_invoice.id;
  v_invoice.status := 'waived';
  v_invoice.waived_reason := v_reason;

  v_member := membership.apply_invoice_to_membership(
    v_invoice, 'Invoice ' || v_invoice.invoice_no || ' waived: ' || v_reason
  );

  perform membership.log_audit(
    v_org, 'invoice.waive', 'invoices', v_invoice.id,
    jsonb_build_object('status', 'open', 'member_status', v_member -> 'status_before',
      'expires_on', v_member -> 'expires_on_before'),
    jsonb_build_object('status', 'waived', 'invoice_no', v_invoice.invoice_no, 'reason', v_reason,
      'member_id', v_member -> 'member_id', 'member_status', v_member -> 'status',
      'expires_on', v_member -> 'expires_on')
  );

  return jsonb_build_object(
    'invoice_id', v_invoice.id,
    'invoice_no', v_invoice.invoice_no,
    'status', 'waived',
    'member_status', v_member -> 'status',
    'expires_on', v_member -> 'expires_on'
  );
end;
$$;

revoke all on function membership.waive_invoice(uuid, text) from public, anon;
grant execute on function membership.waive_invoice(uuid, text) to authenticated, service_role;

comment on function membership.waive_invoice(uuid, text) is
  'MEM-06-2. Owner/admin/treasurer: waive an open invoice with a reason (3-500 characters); refused while a proof waits for review. The waived period counts as covered: the member is activated / extended like a paid invoice. Audits.';
