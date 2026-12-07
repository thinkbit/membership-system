-- Foundation fixes on top of 20261207010000_data_foundation.sql:
--   1. outbox: only org officers (owner/admin/treasurer) may insert queued rows directly.
--   2. audit_log: no direct client inserts; membership.log_audit() is the only write path.
--   3. invoices: at most one live (open/paid) invoice per member per period.
--   4. storage: buckets + storage.objects policies for logos, member photos, payment proofs
--      and custom-field files, with the path convention enforced by storage.foldername().
--
-- Never edit this file after it is merged; add a new migration instead.

-- =============================================================================================
-- 1. outbox: officers only
-- =============================================================================================
-- Members never insert outbox rows directly (that let any member queue "email" to any address).
-- Member-triggered emails (application received, payment proof submitted, ...) are written by
-- server code (route handler / server action using the service role after its own checks) or by
-- a SECURITY DEFINER function that derives the recipient from the database, never from input.
drop policy if exists "outbox_insert_org_members_queued" on membership.outbox;

create policy "outbox_insert_officers_queued"
  on membership.outbox for insert
  to authenticated
  with check (
    status = 'queued'
    and sent_at is null
    and membership.has_org_role(org_id, array['owner', 'admin', 'treasurer'])
  );

comment on table membership.outbox is
  'Simulated email queue. Nothing sends real email; a viewer page shows these rows. Direct inserts: org officers only (status queued). Member-triggered emails go through server code or a SECURITY DEFINER function.';

-- =============================================================================================
-- 2. audit_log: append-only, written only through membership.log_audit()
-- =============================================================================================
drop policy if exists "audit_log_insert_self" on membership.audit_log;

-- No INSERT/UPDATE/DELETE for clients at all (no policies and no grants). Readers keep
-- audit_log_select_managers. Cascades (org delete, profile delete -> actor_id null) still work
-- because referential actions do not need table privileges.
revoke insert, update, delete, truncate on membership.audit_log from anon, authenticated;
revoke update, delete, truncate on membership.audit_log from service_role;

create or replace function membership.log_audit(
  org_id uuid,
  action text,
  target_table text default null,
  target_id uuid default null,
  before jsonb default null,
  after jsonb default null
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_allowed boolean;
  v_id uuid;
begin
  if log_audit.org_id is null then
    raise exception 'org_id is required' using errcode = '22023';
  end if;

  if log_audit.target_table is not null
     and log_audit.target_table !~ '^[a-z_][a-z0-9_]{0,62}$' then
    raise exception 'invalid target_table' using errcode = '22023';
  end if;

  -- Calls without a user come from the service role / SQL editor (anon cannot execute this
  -- function): they are system actions and get actor_id = null.
  if v_uid is not null then
    v_allowed :=
      -- Officers may log any action in their org.
      membership.has_org_role(log_audit.org_id, array['owner', 'admin', 'treasurer'])
      -- Members may only log actions on their own member row or their own payments in this org.
      or (
        log_audit.target_id is not null
        and (
          (
            log_audit.target_table = 'members'
            and exists (
              select 1
              from membership.members m
              where m.id = log_audit.target_id
                and m.org_id = log_audit.org_id
                and m.profile_id = v_uid
            )
          )
          or (
            log_audit.target_table = 'payments'
            and exists (
              select 1
              from membership.payments p
              join membership.invoices i on i.org_id = p.org_id and i.id = p.invoice_id
              join membership.members m on m.org_id = i.org_id and m.id = i.member_id
              where p.id = log_audit.target_id
                and p.org_id = log_audit.org_id
                and m.profile_id = v_uid
            )
          )
        )
      );

    if not v_allowed then
      raise exception 'not allowed to write the audit log of this organization' using errcode = '42501';
    end if;
  end if;

  insert into membership.audit_log (org_id, actor_id, action, target_table, target_id, before, after)
  values (
    log_audit.org_id,
    v_uid,
    log_audit.action,
    log_audit.target_table,
    log_audit.target_id,
    log_audit.before,
    log_audit.after
  )
  returning id into v_id;

  return v_id;
end;
$$;

comment on function membership.log_audit(uuid, text, text, uuid, jsonb, jsonb) is
  'Only write path for membership.audit_log. actor_id = auth.uid(). Officers may log anything in their org; members only actions on their own member row (target_table members) or own payments (target_table payments). Returns the new row id.';

revoke all on function membership.log_audit(uuid, text, text, uuid, jsonb, jsonb) from public, anon;
grant execute on function membership.log_audit(uuid, text, text, uuid, jsonb, jsonb) to authenticated, service_role;

comment on table membership.audit_log is
  'Append-only. Write only with membership.log_audit() (sets actor_id from auth.uid()). No updates or deletes.';

-- =============================================================================================
-- 3. invoices: one live invoice per member per period
-- =============================================================================================
create unique index invoices_one_live_per_member_period
  on membership.invoices (org_id, member_id, period_start)
  where status in ('open', 'paid') and period_start is not null;

comment on index membership.invoices_one_live_per_member_period is
  'At most one open or paid invoice per member per period_start. Void/waived invoices do not count.';

-- =============================================================================================
-- 4. Storage
-- =============================================================================================
-- Buckets (ids are also the names):
--   org-logos           public   2 MB  jpg/png/webp   path <org_id>/<file>
--   member-photos       private  2 MB  jpg/png/webp   path <org_id>/<member_id>/<file>
--   payment-proofs      private  5 MB  jpg/png/webp/pdf  path <org_id>/<member_id>/<file>
--   custom-field-files  private  5 MB  jpg/png/webp/pdf  path <org_id>/<member_id>/<file>
-- Size and MIME limits are enforced by the Storage API; the path rules below by RLS.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('org-logos', 'org-logos', true, 2097152, array['image/jpeg', 'image/png', 'image/webp']),
  ('member-photos', 'member-photos', false, 2097152, array['image/jpeg', 'image/png', 'image/webp']),
  ('payment-proofs', 'payment-proofs', false, 5242880,
    array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
  ('custom-field-files', 'custom-field-files', false, 5242880,
    array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update set
  name = excluded.name,
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Path segment -> uuid without raising on garbage (a bad path must simply not match).
create or replace function membership.try_uuid(value text)
returns uuid
language plpgsql
immutable
set search_path = ''
as $$
begin
  return value::uuid;
exception
  when others then
    return null;
end;
$$;

comment on function membership.try_uuid(text) is 'Casts text to uuid; null when it is not a valid uuid. Used by storage policies.';

-- Stricter than is_my_member(): the member row must belong to the caller AND to `org`,
-- so a path cannot pair one org's folder with a member row from another org.
create or replace function membership.is_my_member_in_org(org uuid, member uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from membership.members m
    where m.id = member
      and m.org_id = org
      and m.profile_id = (select auth.uid())
  );
$$;

comment on function membership.is_my_member_in_org(uuid, uuid) is
  'True when member row `member` is in `org` and belongs to the current auth user. Use in storage policies.';

revoke all on function membership.try_uuid(text) from public;
revoke all on function membership.is_my_member_in_org(uuid, uuid) from public;
grant execute on function membership.try_uuid(text) to anon, authenticated, service_role;
revoke all on function membership.is_my_member_in_org(uuid, uuid) from anon;
grant execute on function membership.is_my_member_in_org(uuid, uuid) to authenticated, service_role;

-- Drop first so the migration can be re-applied on a dev database.
drop policy if exists "org_logos_select_public" on storage.objects;
drop policy if exists "org_logos_insert_managers" on storage.objects;
drop policy if exists "org_logos_update_managers" on storage.objects;
drop policy if exists "org_logos_delete_managers" on storage.objects;
drop policy if exists "member_photos_select_own_or_officers" on storage.objects;
drop policy if exists "member_photos_insert_own" on storage.objects;
drop policy if exists "member_photos_update_own" on storage.objects;
drop policy if exists "member_photos_delete_own" on storage.objects;
drop policy if exists "payment_proofs_select_own_or_officers" on storage.objects;
drop policy if exists "payment_proofs_insert_own" on storage.objects;
drop policy if exists "custom_field_files_select_own_or_officers" on storage.objects;
drop policy if exists "custom_field_files_insert_own" on storage.objects;

-- org-logos: <org_id>/<file>. Public read; owner/admin of that org write. -----------------
create policy "org_logos_select_public"
  on storage.objects for select
  to anon, authenticated
  using (bucket_id = 'org-logos');

create policy "org_logos_insert_managers"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'org-logos'
    and array_length(storage.foldername(name), 1) = 1
    and membership.has_org_role(membership.try_uuid((storage.foldername(name))[1]), array['owner', 'admin'])
  );

create policy "org_logos_update_managers"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'org-logos'
    and array_length(storage.foldername(name), 1) = 1
    and membership.has_org_role(membership.try_uuid((storage.foldername(name))[1]), array['owner', 'admin'])
  )
  with check (
    bucket_id = 'org-logos'
    and array_length(storage.foldername(name), 1) = 1
    and membership.has_org_role(membership.try_uuid((storage.foldername(name))[1]), array['owner', 'admin'])
  );

create policy "org_logos_delete_managers"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'org-logos'
    and array_length(storage.foldername(name), 1) = 1
    and membership.has_org_role(membership.try_uuid((storage.foldername(name))[1]), array['owner', 'admin'])
  );

-- member-photos: <org_id>/<member_id>/<file>. Member reads/writes own; officers read. -------
create policy "member_photos_select_own_or_officers"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'member-photos'
    and array_length(storage.foldername(name), 1) = 2
    and (
      membership.is_my_member_in_org(
        membership.try_uuid((storage.foldername(name))[1]),
        membership.try_uuid((storage.foldername(name))[2])
      )
      or membership.has_org_role(
        membership.try_uuid((storage.foldername(name))[1]), array['owner', 'admin', 'treasurer']
      )
      or (select membership.is_admin())
    )
  );

create policy "member_photos_insert_own"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'member-photos'
    and array_length(storage.foldername(name), 1) = 2
    and membership.is_my_member_in_org(
      membership.try_uuid((storage.foldername(name))[1]),
      membership.try_uuid((storage.foldername(name))[2])
    )
  );

create policy "member_photos_update_own"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'member-photos'
    and array_length(storage.foldername(name), 1) = 2
    and membership.is_my_member_in_org(
      membership.try_uuid((storage.foldername(name))[1]),
      membership.try_uuid((storage.foldername(name))[2])
    )
  )
  with check (
    bucket_id = 'member-photos'
    and array_length(storage.foldername(name), 1) = 2
    and membership.is_my_member_in_org(
      membership.try_uuid((storage.foldername(name))[1]),
      membership.try_uuid((storage.foldername(name))[2])
    )
  );

create policy "member_photos_delete_own"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'member-photos'
    and array_length(storage.foldername(name), 1) = 2
    and membership.is_my_member_in_org(
      membership.try_uuid((storage.foldername(name))[1]),
      membership.try_uuid((storage.foldername(name))[2])
    )
  );

-- payment-proofs: <org_id>/<member_id>/<file>. Member uploads (and reads) own; officers of
-- that org read. No update/delete for clients: proofs are evidence, upload a new file instead.
create policy "payment_proofs_select_own_or_officers"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'payment-proofs'
    and array_length(storage.foldername(name), 1) = 2
    and (
      membership.is_my_member_in_org(
        membership.try_uuid((storage.foldername(name))[1]),
        membership.try_uuid((storage.foldername(name))[2])
      )
      or membership.has_org_role(
        membership.try_uuid((storage.foldername(name))[1]), array['owner', 'admin', 'treasurer']
      )
      or (select membership.is_admin())
    )
  );

create policy "payment_proofs_insert_own"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'payment-proofs'
    and array_length(storage.foldername(name), 1) = 2
    and membership.is_my_member_in_org(
      membership.try_uuid((storage.foldername(name))[1]),
      membership.try_uuid((storage.foldername(name))[2])
    )
  );

-- custom-field-files: same rules as payment-proofs. Files from the public apply form (no member
-- row yet) are uploaded by server code with the service role after the application is saved.
create policy "custom_field_files_select_own_or_officers"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'custom-field-files'
    and array_length(storage.foldername(name), 1) = 2
    and (
      membership.is_my_member_in_org(
        membership.try_uuid((storage.foldername(name))[1]),
        membership.try_uuid((storage.foldername(name))[2])
      )
      or membership.has_org_role(
        membership.try_uuid((storage.foldername(name))[1]), array['owner', 'admin', 'treasurer']
      )
      or (select membership.is_admin())
    )
  );

create policy "custom_field_files_insert_own"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'custom-field-files'
    and array_length(storage.foldername(name), 1) = 2
    and membership.is_my_member_in_org(
      membership.try_uuid((storage.foldername(name))[1]),
      membership.try_uuid((storage.foldername(name))[2])
    )
  );
