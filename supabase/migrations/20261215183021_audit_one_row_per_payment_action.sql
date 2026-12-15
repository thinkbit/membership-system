-- Fix for issue #92: one audit row per change, also for the MEM-06 payment and invoice functions.
--
-- The rule (MEM-02-5, 20261211003441_audit_log_viewer.sql): every create, edit or delete of a
-- membership level, member, invoice, payment or officer role writes exactly ONE audit_log row.
--
-- The MEM-06 functions issue_invoice(), submit_payment(), confirm_payment(), reject_payment() and
-- waive_invoice() write their own, richer audit row with log_audit() (invoice.issue,
-- payment.submit, payment.confirm, payment.reject, invoice.waive: reason, receipt number, member
-- status before/after). The row trigger then wrote a second row for the same change
-- (invoice.create / payment.create / payment.update / invoice.update), so rejecting a payment
-- left two rows. The old SQL test did not notice because it rejected with a direct UPDATE, which
-- RLS has silently refused since MEM-06-2 (officers change payments only through the functions).
--
-- Fix: audit_row_change() skips its row when the change is made by one of those functions on the
-- row that function logs itself (payments for submit/confirm/reject, invoices for issue/waive).
-- Other rows those functions change keep their trigger row (for example the invoice that
-- confirm_payment() marks paid, and the member it extends). Everything else is unchanged.
--
-- Never edit this file after it is merged; add a new migration instead.

create or replace function membership.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entity text := tg_argv[0];
  -- Columns whose change alone is not logged (second trigger argument, a text[] literal).
  v_ignore text[] := coalesce(nullif(tg_argv[1], '')::text[], '{}'::text[]);
  v_old jsonb;
  v_new jsonb;
  v_before jsonb;
  v_after jsonb;
  v_action text;
  v_org uuid;
  v_key text;
  v_uid uuid := (select auth.uid());
  v_context text;
begin
  -- Changes made by a function that writes its own audit row for this row: log once, there.
  if tg_table_name in ('payments', 'invoices') then
    get diagnostics v_context = pg_context;
    if (tg_table_name = 'payments'
        and v_context ~ 'function membership\.(submit_payment|confirm_payment|reject_payment)\(')
       or (tg_table_name = 'invoices'
        and v_context ~ 'function membership\.(issue_invoice|waive_invoice)\(') then
      return null;
    end if;
  end if;

  if tg_op <> 'INSERT' then
    v_old := to_jsonb(old);
  end if;
  if tg_op <> 'DELETE' then
    v_new := to_jsonb(new);
  end if;
  v_org := coalesce(v_new ->> 'org_id', v_old ->> 'org_id')::uuid;

  -- The organization itself is being deleted (FK cascade): its audit log goes with it.
  if not exists (select 1 from membership.organizations o where o.id = v_org) then
    return null;
  end if;

  if tg_op = 'INSERT' then
    v_action := v_entity || '.create';
    v_after := v_new;
  elsif tg_op = 'DELETE' then
    v_action := v_entity || '.delete';
    v_before := v_old;
  else
    v_action := v_entity || '.update';
    v_before := '{}'::jsonb;
    v_after := '{}'::jsonb;
    for v_key in select jsonb_object_keys(v_new) loop
      continue when v_key = any (v_ignore);
      if (v_new -> v_key) is distinct from (v_old -> v_key) then
        v_before := v_before || jsonb_build_object(v_key, v_old -> v_key);
        v_after := v_after || jsonb_build_object(v_key, v_new -> v_key);
      end if;
    end loop;
    if v_after = '{}'::jsonb then
      return null; -- nothing that matters changed
    end if;
  end if;

  insert into membership.audit_log (org_id, actor_id, action, target_table, target_id, before, after, created_at)
  values (
    v_org,
    -- actor_id references profiles: a caller without a profile row is logged as the system.
    (select p.id from membership.profiles p where p.id = v_uid),
    v_action,
    tg_table_name,
    coalesce(v_new ->> 'id', v_old ->> 'id')::uuid,
    v_before,
    v_after,
    -- clock_timestamp(): several changes in one transaction keep their real order.
    clock_timestamp()
  );

  return null;
end;
$$;

comment on function membership.audit_row_change() is
  'AFTER row trigger: writes one audit_log row per created, edited or deleted row (action <entity>.create|update|delete, actor auth.uid(), before/after). Skips the payment / invoice row that submit_payment, confirm_payment, reject_payment, issue_invoice or waive_invoice logs itself (#92). Args: entity name, optional text[] of columns ignored on update.';

revoke all on function membership.audit_row_change() from public, anon, authenticated;
