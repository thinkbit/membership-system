-- MEM-04-5 Join & applications: Stretch
-- Custom fields builder rules and private file answers on the public join form. No new tables.
--
--   membership.custom_field_label_key(label)     the form of a label the blocklist is matched on
--   membership.is_government_id_label(label)     true for a label that asks for a government ID
--                                                (TIN, SSS number, passport no., PhilHealth ID, ...).
--                                                Mirror of isGovernmentIdLabel() in
--                                                src/lib/domain/custom-field.ts: change both together.
--   trigger custom_fields_validate               refuses a government ID label (CF001), bad choice
--                                                options (CF002), a third file field in an org
--                                                (CF003), a type change to or from file (CF004), and
--                                                moving a field to another org (42501)
--   membership.set_custom_field_order(org, field_ids)
--                                                owners/admins: rewrite sort_order in one statement
--   trigger applications_validate_file_answers   public submissions: created_at is always now(), and
--                                                a file field's answer must be the server-built path
--                                                <org_id>/applications/<application_id>/<field_id>.<ext>
--                                                (AP006)
--   membership.can_upload_application_file(name) Storage RLS helper: a visitor may upload exactly the
--                                                paths their own application declares, for 15 minutes
--                                                after submitting it
--   storage policies on bucket custom-field-files:
--     custom_field_files_insert_application      anon/authenticated upload, via the helper above
--     custom_field_files_select_application_managers
--                                                only the org's owners and admins read applicant files
--                                                (not treasurers, not the applicant, not other orgs)
--
-- Existing rows are not re-checked: a field saved before this migration keeps its label until it
-- is renamed, and the app never shows a government ID field on the join page.

-- ---------------------------------------------------------------------------------------------
-- 1. Government ID blocklist
-- ---------------------------------------------------------------------------------------------

-- Accents removed, lower case, apostrophes dropped, other punctuation and spaces collapsed to one
-- space, spelled-out letters joined ("S.S.S." -> "sss"). Mirror of labelMatchKey().
create or replace function membership.custom_field_label_key(label text)
returns text
language sql
immutable
set search_path = ''
as $$
  select regexp_replace(
    btrim(regexp_replace(
      regexp_replace(
        lower(regexp_replace(normalize(coalesce(label, ''), NFKD), '[̀-ͯ]', '', 'g')),
        '[''‘’`´]', '', 'g'),
      '[^a-z0-9]+', ' ', 'g')),
    '(?<=(?:^| )[a-z0-9]) (?=[a-z0-9](?: |$))', '', 'g');
$$;

comment on function membership.custom_field_label_key(text) is
  'Normalized form of a custom field label for the government ID blocklist (mirror of labelMatchKey() in src/lib/domain/custom-field.ts).';

-- Whole-word patterns plus a few long words matched with the spaces removed. Mirror of
-- BLOCKED_LABEL_PATTERNS and BLOCKED_LABEL_COMPACT in src/lib/domain/custom-field.ts.
create or replace function membership.is_government_id_label(label text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  with k as (select membership.custom_field_label_key(label) as key)
  select k.key <> '' and (
    k.key ~ (
      '\y(tin|sss|ssn|gsis|umid|hdmf|philsys|philid|ephilid|prc|lto|nbi|osca|comelec|pasaporte|lisensya)\y'
      || '|\yphil ?health\y'
      || '|\ypag ?ibig\y'
      || '|\ypassports?\y'
      || '|\ysocial security\y'
      || '|\ytax(payer)? (identification|id|number|no)\y'
      || '|\ynational (id|identification|identity)\y'
      || '|\yphilippine identification\y'
      || '|\yunified multi ?purpose\y'
      || '|\ydriv(er|ers|ing) licen[cs]e\y'
      || '|\yvoters? (id|identification|certificate|cert|card|number|no)\y'
      || '|\ypostal (id|identification)\y'
      || '|\ypwd (id|card|number|no)\y'
      || '|\ysenior citizens? (id|card|number|no)\y'
      || '|\y(gov|govt|government) (issued )?(id|identification)\y'
      || '|\yvalid (id|identification)\y'
      || '|\ypolice clearance\y'
    )
    or replace(k.key, ' ', '') ~ (
      'philhealth|pagibig|passport|philsys|socialsecurity|taxidentification|taxpayeridentification'
      || '|driverslicen|driverlicen|drivinglicen'
    )
  )
  from k;
$$;

comment on function membership.is_government_id_label(text) is
  'True when a custom field label asks for a government ID (TIN, SSS, PhilHealth, passport, ...). Mirror of isGovernmentIdLabel().';

revoke all on function membership.custom_field_label_key(text) from public;
revoke all on function membership.is_government_id_label(text) from public;
grant execute on function membership.custom_field_label_key(text) to anon, authenticated, service_role;
grant execute on function membership.is_government_id_label(text) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- 2. Builder rules on custom_fields
-- ---------------------------------------------------------------------------------------------

create or replace function membership.custom_fields_validate()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
begin
  if tg_op = 'UPDATE' and (new.org_id is distinct from old.org_id or new.id is distinct from old.id) then
    raise exception 'A custom field cannot be moved to another organization.' using errcode = '42501';
  end if;

  if (tg_op = 'INSERT' or new.label is distinct from old.label)
     and membership.is_government_id_label(new.label) then
    raise exception 'Government IDs are not collected. Choose a different label.' using errcode = 'CF001';
  end if;

  if tg_op = 'INSERT' or new.options is distinct from old.options or new.field_type is distinct from old.field_type then
    -- Choice options: 1 to 50 distinct texts of 1 to 100 characters (custom_fields_choice_has_options
    -- already requires one). Other types keep no options.
    if new.field_type <> 'choice' and new.options <> '[]'::jsonb then
      raise exception 'Only choice fields have options.' using errcode = 'CF002';
    end if;
    if new.field_type = 'choice' and (
      jsonb_array_length(new.options) > 50
      or exists (
        select 1 from jsonb_array_elements(new.options) as e(value)
        where jsonb_typeof(e.value) <> 'string' or char_length(btrim(e.value #>> '{}')) not between 1 and 100
      )
      or (select count(distinct lower(btrim(o))) from jsonb_array_elements_text(new.options) as t(o))
         <> jsonb_array_length(new.options)
    ) then
      raise exception 'Choice options must be 1 to 50 different texts of at most 100 characters.' using errcode = 'CF002';
    end if;
  end if;

  if tg_op = 'UPDATE' and (new.field_type = 'file') <> (old.field_type = 'file') then
    raise exception 'A file field cannot change type, and other fields cannot become file fields.'
      using errcode = 'CF004';
  end if;

  if tg_op = 'INSERT' and new.field_type = 'file' then
    -- Two officers adding file fields at the same time must not both pass the count.
    perform pg_advisory_xact_lock(hashtextextended('custom_fields_file:' || new.org_id::text, 0));
    select count(*) into v_count
    from membership.custom_fields f
    where f.org_id = new.org_id and f.field_type = 'file';
    if v_count >= 2 then
      raise exception 'An organization can have at most 2 file fields.' using errcode = 'CF003';
    end if;
  end if;

  return new;
end;
$$;

comment on function membership.custom_fields_validate() is
  'Trigger: custom field rules of the builder (MEM-04-5): no government ID labels, valid choice options, at most 2 file fields, file type fixed, org fixed.';

revoke all on function membership.custom_fields_validate() from public, anon, authenticated;

create trigger custom_fields_validate
  before insert or update on membership.custom_fields
  for each row execute function membership.custom_fields_validate();

-- Same contract as set_level_order(): field_ids lists every field of the org once, first to last.
create or replace function membership.set_custom_field_order(org uuid, field_ids uuid[])
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_expected integer;
begin
  if not membership.has_org_role(org, array['owner', 'admin']) then
    raise exception 'only org owners and admins can reorder custom fields' using errcode = '42501';
  end if;

  select count(*) into v_expected from membership.custom_fields f where f.org_id = org;

  if field_ids is null
     or cardinality(field_ids) <> v_expected
     or (select count(distinct x) from unnest(field_ids) as x) <> v_expected
     or (select count(*) from membership.custom_fields f where f.org_id = org and f.id = any (field_ids))
        <> v_expected then
    raise exception 'field_ids must list every custom field of the organization once' using errcode = '22023';
  end if;

  update membership.custom_fields f
  set sort_order = o.position::integer
  from unnest(field_ids) with ordinality as o(id, position)
  where f.org_id = org
    and f.id = o.id
    and f.sort_order is distinct from o.position::integer;
end;
$$;

comment on function membership.set_custom_field_order(uuid, uuid[]) is
  'Sets the join form order of an org''s custom fields (owner/admin). field_ids lists every field once, first to last.';

revoke all on function membership.set_custom_field_order(uuid, uuid[]) from public, anon;
grant execute on function membership.set_custom_field_order(uuid, uuid[]) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- 3. File answers on public submissions
-- ---------------------------------------------------------------------------------------------

-- SECURITY DEFINER for the same reason as applications_before_insert(): the API role is read from
-- the `role` setting PostgREST sets. Seed data, the service role and the SQL editor are not
-- checked.
create or replace function membership.applications_validate_file_answers()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := coalesce(nullif(current_setting('role', true), ''), 'none');
  v_field_id uuid;
  v_answer jsonb;
begin
  if v_role not in ('anon', 'authenticated') then
    return new;
  end if;

  -- The upload window and the abuse limits count from created_at, so the caller cannot set it.
  new.created_at := now();

  for v_field_id in
    select f.id from membership.custom_fields f where f.org_id = new.org_id and f.field_type = 'file'
  loop
    v_answer := new.answers -> (v_field_id::text);
    if v_answer is not null and (
      jsonb_typeof(v_answer) <> 'string'
      or (v_answer #>> '{}') !~ (
        '^' || new.org_id::text || '/applications/' || new.id::text || '/' || v_field_id::text
        || '\.(jpg|png|webp|pdf)$'
      )
    ) then
      raise exception 'A file answer must name this application''s own upload.' using errcode = 'AP006';
    end if;
  end loop;

  return new;
end;
$$;

comment on function membership.applications_validate_file_answers() is
  'Trigger: public submissions get created_at = now(), and file answers must be <org_id>/applications/<id>/<field_id>.<ext> (MEM-04-5).';

revoke all on function membership.applications_validate_file_answers() from public, anon, authenticated;

create trigger applications_validate_file_answers
  before insert on membership.applications
  for each row execute function membership.applications_validate_file_answers();

-- ---------------------------------------------------------------------------------------------
-- 4. Storage: applicant files in custom-field-files
-- ---------------------------------------------------------------------------------------------
-- Path <org_id>/applications/<application_id>/<field_id>.<ext>. The existing member paths
-- <org_id>/<member_id>/<file> (two folders) keep their own policies; these policies match three
-- folders only, so neither set can read or write the other's files.

-- SECURITY DEFINER so it can read the application (visitors cannot). True only when the object
-- name is exactly the answer of a file field on an application submitted in the last 15 minutes.
-- Application ids are created by the server and never sent to the browser.
create or replace function membership.can_upload_application_file(object_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from membership.applications a
    join membership.custom_fields f on f.org_id = a.org_id and f.field_type = 'file'
    where split_part(object_name, '/', 2) = 'applications'
      and a.org_id = membership.try_uuid(split_part(object_name, '/', 1))
      and a.id = membership.try_uuid(split_part(object_name, '/', 3))
      and a.created_at > now() - interval '15 minutes'
      and a.answers ->> f.id::text = object_name
  );
$$;

comment on function membership.can_upload_application_file(text) is
  'Storage RLS helper: true when object_name is a file answer of an application submitted in the last 15 minutes.';

revoke all on function membership.can_upload_application_file(text) from public;
grant execute on function membership.can_upload_application_file(text) to anon, authenticated, service_role;

drop policy if exists "custom_field_files_insert_application" on storage.objects;
drop policy if exists "custom_field_files_select_application_managers" on storage.objects;

-- No update or delete policy: an applicant cannot replace or remove a file once uploaded.
create policy "custom_field_files_insert_application"
  on storage.objects for insert
  to anon, authenticated
  with check (
    bucket_id = 'custom-field-files'
    and array_length(storage.foldername(name), 1) = 3
    and (storage.foldername(name))[2] = 'applications'
    and membership.can_upload_application_file(name)
  );

-- Owners and admins of the org only. Applicant files are not shown to treasurers or members, and
-- (unlike most tables) not to platform admins either: they hold applicants' documents.
create policy "custom_field_files_select_application_managers"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'custom-field-files'
    and array_length(storage.foldername(name), 1) = 3
    and (storage.foldername(name))[2] = 'applications'
    and membership.has_org_role(membership.try_uuid((storage.foldername(name))[1]), array['owner', 'admin'])
  );
