-- MEM-09-1: Communications, core: email templates with merge fields, and queueing an email from a
-- template to one member. Every email stays a queued outbox row: nothing is ever sent for real.
--
-- 1. membership.email_templates: per-org templates (name, subject, body). Owners and admins of
--    the org read and write them; platform admins read. Merge fields are written {{name}},
--    {{level}}, {{expiry}}, {{amount}} and {{org}}; any other {{...}} is refused by a CHECK
--    constraint (and, with a friendlier message, by the server action).
-- 2. Pure helpers, mirrored in TypeScript (src/lib/domain/email-template.ts, keep both in sync):
--      email_template_unknown_fields(text) -> text[]   unknown merge field names, in order
--      render_merge_fields(text, jsonb)    -> text     fills the known fields in one pass; a
--                                                       missing value becomes '—'
-- 3. member_merge_values(org, member) -> jsonb: the values for one member (internal):
--      name   = members.full_name
--      level  = the level's name
--      expiry = expires_on as '31 Dec 2026' (missing for lifetime / no date)
--      amount = the member's latest open invoice, else the level's dues, as '₱1,500.00'
--      org    = the organization's name
-- 4. queue_template_email(template, member) -> uuid: owner/admin of the template's org renders
--    the template for one member of the same org and queues one outbox row (template
--    'org.template'); the recipient always comes from the member row. Audit: template.email_queued.
--
-- Never edit this file after it is merged; add a new migration instead.

-- =============================================================================================
-- 1. Pure helpers
-- =============================================================================================

create or replace function membership.email_merge_field_names()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['name', 'level', 'expiry', 'amount', 'org']::text[];
$$;

comment on function membership.email_merge_field_names() is
  'MEM-09-1. The merge fields templates and announcements may use. Mirrors MERGE_FIELDS in src/lib/domain/email-template.ts.';

create or replace function membership.email_template_unknown_fields(t text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(f.name order by f.first_at), array[]::text[])
  from (
    select btrim(m[1], E' \t\r\n') as name, min(n) as first_at
    from regexp_matches(coalesce(t, ''), '\{\{([^{}]*)\}\}', 'g') with ordinality as r (m, n)
    group by 1
  ) f
  where f.name <> all (membership.email_merge_field_names());
$$;

comment on function membership.email_template_unknown_fields(text) is
  'MEM-09-1. Names inside {{...}} that are not merge fields, in order of first use (empty array when all are known). Mirrors findUnknownMergeFields().';

create or replace function membership.render_merge_fields(t text, vals jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_result text := '';
  v_rest text := coalesce(t, '');
  v_match text[];
  v_token text;
  v_pos integer;
  v_key text;
begin
  -- One left-to-right pass, so a value that itself contains {{level}} is never filled again.
  loop
    v_match := regexp_match(v_rest, '\{\{([^{}]*)\}\}');
    exit when v_match is null;
    v_token := '{{' || v_match[1] || '}}';
    v_pos := strpos(v_rest, v_token);
    v_key := btrim(v_match[1], E' \t\r\n');
    v_result := v_result || left(v_rest, v_pos - 1) ||
      case
        when v_key = any (membership.email_merge_field_names())
          then coalesce(nullif(btrim(vals ->> v_key), ''), '—')
        else v_token
      end;
    v_rest := substr(v_rest, v_pos + length(v_token));
  end loop;
  return v_result || v_rest;
end;
$$;

comment on function membership.render_merge_fields(text, jsonb) is
  'MEM-09-1. Fills {{name}}, {{level}}, {{expiry}}, {{amount}}, {{org}} from vals; a missing or empty value becomes an em dash. Text stays plain text. Mirrors renderMergeFields().';

-- =============================================================================================
-- 2. email_templates
-- =============================================================================================
create table membership.email_templates (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references membership.organizations (id) on delete cascade,
  name text not null,
  subject text not null,
  body text not null,
  created_by uuid references membership.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint email_templates_org_id_id_key unique (org_id, id),
  constraint email_templates_name_length check (char_length(btrim(name)) between 1 and 100),
  constraint email_templates_subject_length check (char_length(btrim(subject)) between 1 and 200),
  constraint email_templates_subject_one_line check (subject !~ '[\r\n]'),
  constraint email_templates_body_length check (char_length(btrim(body)) between 1 and 10000),
  constraint email_templates_known_fields check (
    cardinality(membership.email_template_unknown_fields(subject)) = 0
    and cardinality(membership.email_template_unknown_fields(body)) = 0
  )
);

create unique index email_templates_org_name_key on membership.email_templates (org_id, lower(btrim(name)));

comment on table membership.email_templates is
  'MEM-09-1. Email templates per org. Merge fields: {{name}}, {{level}}, {{expiry}}, {{amount}}, {{org}}. Owners/admins write; platform admins read.';

create or replace function membership.email_templates_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  new.org_id := old.org_id; -- a template never moves to another org
  new.created_by := old.created_by;
  new.created_at := old.created_at;
  return new;
end;
$$;

create trigger email_templates_touch
  before update on membership.email_templates
  for each row execute function membership.email_templates_touch();

alter table membership.email_templates enable row level security;

create policy "email_templates_select_managers"
  on membership.email_templates for select
  to authenticated
  using (membership.has_org_role(org_id, array['owner', 'admin']) or (select membership.is_admin()));

create policy "email_templates_insert_managers"
  on membership.email_templates for insert
  to authenticated
  with check (membership.has_org_role(org_id, array['owner', 'admin']));

create policy "email_templates_update_managers"
  on membership.email_templates for update
  to authenticated
  using (membership.has_org_role(org_id, array['owner', 'admin']))
  with check (membership.has_org_role(org_id, array['owner', 'admin']));

create policy "email_templates_delete_managers"
  on membership.email_templates for delete
  to authenticated
  using (membership.has_org_role(org_id, array['owner', 'admin']));

revoke all on membership.email_templates from anon;
revoke truncate on membership.email_templates from authenticated;

-- =============================================================================================
-- 3. Values for one member
-- =============================================================================================
create or replace function membership.member_merge_values(org uuid, member uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'name', m.full_name,
    'level', l.name,
    'expiry', membership.format_plain_date(m.expires_on),
    'amount', membership.format_php(coalesce(
      (select i.amount_centavos from membership.invoices i
        where i.org_id = m.org_id and i.member_id = m.id and i.status = 'open'
        order by i.created_at desc limit 1),
      l.dues_centavos
    )),
    'org', o.name
  )
  from membership.members m
  join membership.membership_levels l on l.org_id = m.org_id and l.id = m.level_id
  join membership.organizations o on o.id = m.org_id
  where m.org_id = member_merge_values.org and m.id = member_merge_values.member;
$$;

comment on function membership.member_merge_values(uuid, uuid) is
  'MEM-09-1 (internal). Merge field values for one member: name, level, expiry (31 Dec 2026), amount (latest open invoice, else level dues, as ₱1,500.00), org.';

-- =============================================================================================
-- 4. Queue a template email to one member
-- =============================================================================================
create or replace function membership.queue_template_email(p_template uuid, p_member uuid)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_template membership.email_templates%rowtype;
  v_member membership.members%rowtype;
  v_values jsonb;
  v_subject text;
  v_text text;
  v_outbox_id uuid;
begin
  select * into v_template from membership.email_templates t where t.id = p_template;
  -- Same answer for "does not exist" and "not yours".
  if not found or not membership.has_org_role(v_template.org_id, array['owner', 'admin']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  select * into v_member from membership.members m
  where m.org_id = v_template.org_id and m.id = p_member;
  if not found then
    raise exception 'member not found in this organization' using errcode = 'P0002';
  end if;

  v_values := membership.member_merge_values(v_template.org_id, v_member.id);
  v_subject := membership.render_merge_fields(v_template.subject, v_values);
  v_text := membership.render_merge_fields(v_template.body, v_values);

  insert into membership.outbox (org_id, to_email, template, payload)
  values (v_template.org_id, v_member.email, 'org.template', jsonb_build_object(
    'template_id', v_template.id,
    'template_name', v_template.name,
    'member_id', v_member.id,
    'member_name', v_member.full_name,
    'subject', v_subject,
    'text', v_text
  ))
  returning id into v_outbox_id;

  perform membership.log_audit(
    v_template.org_id, 'template.email_queued', 'outbox', v_outbox_id, null,
    jsonb_build_object('template_id', v_template.id, 'member_id', v_member.id)
  );
  return v_outbox_id;
end;
$$;

comment on function membership.queue_template_email(uuid, uuid) is
  'MEM-09-1. Owner/admin: renders a template for one member of the same org and queues one outbox row (template org.template, recipient from the member row). Returns the outbox id. 42501 otherwise, P0002 for a member of another org.';

-- =============================================================================================
-- Grants (new routines get EXECUTE for anon/authenticated by default privileges)
-- =============================================================================================
revoke all on function membership.email_merge_field_names() from public, anon;
revoke all on function membership.email_template_unknown_fields(text) from public, anon;
revoke all on function membership.render_merge_fields(text, jsonb) from public, anon;
revoke all on function membership.email_templates_touch() from public, anon, authenticated;
revoke all on function membership.member_merge_values(uuid, uuid) from public, anon, authenticated;
revoke all on function membership.queue_template_email(uuid, uuid) from public, anon;
grant execute on function membership.email_merge_field_names() to authenticated, service_role;
grant execute on function membership.email_template_unknown_fields(text) to authenticated, service_role;
grant execute on function membership.render_merge_fields(text, jsonb) to authenticated, service_role;
grant execute on function membership.member_merge_values(uuid, uuid) to service_role;
grant execute on function membership.queue_template_email(uuid, uuid) to authenticated, service_role;
