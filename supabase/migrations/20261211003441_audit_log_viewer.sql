-- MEM-02-5 (sign-in & roles, stretch): automatic audit trail and an owner-only audit log viewer.
--
--   1. membership.audit_row_change(): AFTER INSERT/UPDATE/DELETE trigger on membership_levels,
--      members, invoices, payments and org_roles. Every created, edited or deleted row writes
--      exactly one audit_log row: action `<entity>.create|update|delete`, actor = auth.uid()
--      (null for system jobs and the SQL editor), before/after values. Creates store the new row
--      as `after`, deletes the old row as `before`, updates only the columns that changed. An
--      update that changes nothing (or only membership_levels.sort_order, which the app logs as
--      one `membership_level.reorder` row) writes nothing. Rows removed because their whole
--      organization is deleted are not logged (the log is deleted with the org).
--      App code must therefore NOT also call log_audit() for these five tables' writes.
--   2. audit_log is append-only for everyone, table owner included: a BEFORE UPDATE/DELETE trigger
--      and a BEFORE TRUNCATE trigger refuse every change. The only exceptions are the foreign key
--      cascades: deleting an organization deletes its log, and deleting a profile sets actor_id
--      to null (nothing else on the row may change).
--   3. Reading: the audit log is the organization OWNER's (plus platform admins, read-only).
--      Org admins and treasurers no longer read it. membership.list_audit_log() returns one page,
--      newest first, with the actor's name and a readable label for the target.

-- =============================================================================================
-- 1. Audit trigger
-- =============================================================================================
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
begin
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
  'AFTER row trigger: writes one audit_log row per created, edited or deleted row (action <entity>.create|update|delete, actor auth.uid(), before/after). Args: entity name, optional text[] of columns ignored on update.';

revoke all on function membership.audit_row_change() from public, anon, authenticated;

create trigger membership_levels_audit
  after insert or update or delete on membership.membership_levels
  for each row execute function membership.audit_row_change('membership_level', '{sort_order}');

create trigger members_audit
  after insert or update or delete on membership.members
  for each row execute function membership.audit_row_change('member');

create trigger invoices_audit
  after insert or update or delete on membership.invoices
  for each row execute function membership.audit_row_change('invoice');

create trigger payments_audit
  after insert or update or delete on membership.payments
  for each row execute function membership.audit_row_change('payment');

create trigger org_roles_audit
  after insert or update or delete on membership.org_roles
  for each row execute function membership.audit_row_change('org_role');

-- =============================================================================================
-- 2. audit_log is append-only, also for the table owner and the service role
-- =============================================================================================
create or replace function membership.audit_log_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- pg_trigger_depth() > 1: the statement comes from a foreign key action, not from a client.
  if pg_trigger_depth() > 1 then
    -- organizations -> audit_log on delete cascade
    if tg_op = 'DELETE'
       and not exists (select 1 from membership.organizations o where o.id = old.org_id) then
      return old;
    end if;
    -- profiles -> audit_log.actor_id on delete set null (nothing else may change)
    if tg_op = 'UPDATE'
       and new.actor_id is null
       and (to_jsonb(new) - 'actor_id') = (to_jsonb(old) - 'actor_id') then
      return new;
    end if;
  end if;
  raise exception 'audit_log is append-only' using errcode = '42501';
end;
$$;

revoke all on function membership.audit_log_append_only() from public, anon, authenticated;

create trigger audit_log_append_only
  before update or delete on membership.audit_log
  for each row execute function membership.audit_log_append_only();

create trigger audit_log_no_truncate
  before truncate on membership.audit_log
  for each statement execute function membership.audit_log_append_only();

-- =============================================================================================
-- 3. Read access: owners (and platform admins) only
-- =============================================================================================
drop policy if exists "audit_log_select_managers" on membership.audit_log;

create policy "audit_log_select_owners"
  on membership.audit_log for select
  to authenticated
  using (membership.has_org_role(org_id, array['owner']) or (select membership.is_admin()));

create or replace function membership.list_audit_log(
  org uuid,
  max_rows integer default 50,
  before_created_at timestamptz default null,
  before_id uuid default null
)
returns table (
  id uuid,
  created_at timestamptz,
  actor_id uuid,
  actor_name text,
  actor_email text,
  action text,
  target_table text,
  target_id uuid,
  target_label text,
  before jsonb,
  after jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (membership.has_org_role(list_audit_log.org, array['owner']) or membership.is_admin()) then
    raise exception 'only the owner can read the audit log of this organization' using errcode = '42501';
  end if;

  return query
  select
    l.id,
    l.created_at,
    l.actor_id,
    p.display_name,
    p.email,
    l.action,
    l.target_table,
    l.target_id,
    case l.target_table
      when 'members' then coalesce(
        (select m.full_name || coalesce(' (' || m.member_no || ')', '')
         from membership.members m where m.org_id = l.org_id and m.id = l.target_id),
        gone.last_values ->> 'full_name', l.after ->> 'full_name', l.before ->> 'full_name')
      when 'membership_levels' then coalesce(
        (select ml.name from membership.membership_levels ml where ml.org_id = l.org_id and ml.id = l.target_id),
        gone.last_values ->> 'name', l.after ->> 'name', l.before ->> 'name')
      when 'invoices' then coalesce(
        (select i.invoice_no from membership.invoices i where i.org_id = l.org_id and i.id = l.target_id),
        gone.last_values ->> 'invoice_no', l.after ->> 'invoice_no', l.before ->> 'invoice_no')
      when 'payments' then coalesce(
        (select 'Payment for ' || i.invoice_no
         from membership.payments pay
         join membership.invoices i on i.org_id = pay.org_id and i.id = pay.invoice_id
         where pay.org_id = l.org_id and pay.id = l.target_id),
        (select 'Payment for ' || i.invoice_no
         from membership.invoices i
         where i.org_id = l.org_id
           and i.id = coalesce(gone.last_values ->> 'invoice_id', l.after ->> 'invoice_id', l.before ->> 'invoice_id')::uuid),
        (select 'Payment for ' || (gi.before ->> 'invoice_no')
         from membership.audit_log gi
         where gi.org_id = l.org_id and gi.target_table = 'invoices' and gi.after is null
           and gi.target_id = coalesce(gone.last_values ->> 'invoice_id', l.after ->> 'invoice_id', l.before ->> 'invoice_id')::uuid
         limit 1))
      when 'org_roles' then (
        select coalesce(rp.display_name, rp.email)
        from membership.profiles rp
        where rp.id = coalesce(
          (select r.profile_id from membership.org_roles r where r.org_id = l.org_id and r.id = l.target_id),
          coalesce(gone.last_values ->> 'profile_id', l.after ->> 'profile_id', l.before ->> 'profile_id')::uuid))
      when 'organizations' then (
        select o.name from membership.organizations o where o.id = l.org_id)
      else null
    end,
    l.before,
    l.after
  from membership.audit_log l
  left join membership.profiles p on p.id = l.actor_id
  -- A deleted target is labelled with its last values (the `before` of its delete row).
  left join lateral (
    select d.before as last_values
    from membership.audit_log d
    where d.org_id = l.org_id and d.target_table = l.target_table and d.target_id = l.target_id
      and d.action like '%.delete'
    order by d.created_at desc
    limit 1
  ) gone on true
  where l.org_id = list_audit_log.org
    and (
      list_audit_log.before_created_at is null
      or (l.created_at, l.id) < (list_audit_log.before_created_at, coalesce(list_audit_log.before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid))
    )
  order by l.created_at desc, l.id desc
  limit least(greatest(coalesce(list_audit_log.max_rows, 50), 1), 200);
end;
$$;

comment on function membership.list_audit_log(uuid, integer, timestamptz, uuid) is
  'One page of an org''s audit log, newest first (keyset: pass the last row''s created_at and id). Owner or platform admin only (42501 otherwise). Adds the actor''s name/email and a readable target label.';

revoke all on function membership.list_audit_log(uuid, integer, timestamptz, uuid) from public, anon;
grant execute on function membership.list_audit_log(uuid, integer, timestamptz, uuid) to authenticated;
