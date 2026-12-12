-- MEM-08-5: opt-in member directory (members-only page in the portal and a public page).
--
-- The org setting settings.directory_enabled (default false, owners/admins change it) turns the
-- directory on. A member appears only when they opted in (members.directory_opt_in) and are in
-- good standing (active or grace). Their name is always shown; every other value is shown only
-- when they picked it in members.directory_fields:
--   level, batch, member_no, member_since, email, phone, custom:<custom_fields.id>
-- email and phone are shown only in the members-only directory, never on the public page.
-- custom:<id> is shown only while that field is marked show_in_directory and is not a file field.
-- Filtering by level or batch only matches members who show that value, so a hidden level or batch
-- is never revealed by a filter.
--
-- members has RLS that lets a member read only their own row, so both pages read through
-- SECURITY DEFINER functions that return only these values:
--   membership.member_directory(org_id, search, level_id, batch, page)  authenticated: officers,
--       platform admins and the org's members in good standing; null when the directory is off.
--   membership.public_directory(org_slug, search, level_id, batch, page)  anon: null when off.
-- Both call membership.directory_page(), which no API role can execute directly.
--
-- No new tables. New column members.directory_fields; the member guard trigger now lets only the
-- member themself (or an owner/admin) change it, like directory_opt_in.

-- ---------------------------------------------------------------------------------------------
-- Column: the fields a member shows in the directory
-- ---------------------------------------------------------------------------------------------
create or replace function membership.is_directory_field_list(keys text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(cardinality(keys), 0) <= 40
    and coalesce(bool_and(
      k ~ '^(level|batch|member_no|member_since|email|phone|custom:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$'
    ), true)
  from unnest(keys) as k;
$$;

comment on function membership.is_directory_field_list(text[]) is
  'MEM-08-5: true when every key is a known directory field (level, batch, member_no, member_since, email, phone, custom:<uuid>).';

alter table membership.members
  add column directory_fields text[] not null default '{}'::text[],
  add constraint members_directory_fields_known check (membership.is_directory_field_list(directory_fields));

comment on column membership.members.directory_fields is
  'MEM-08-5: values the member shows in the directory besides their name: level, batch, member_no, member_since, email, phone (members-only page), custom:<custom_fields.id>.';

create index members_org_directory_idx on membership.members (org_id, lower(full_name))
  where directory_opt_in;

-- ---------------------------------------------------------------------------------------------
-- Guard: only the member (or an owner/admin) changes their directory choices
-- (same function as in the data foundation migration, plus directory_fields in the member set).
-- ---------------------------------------------------------------------------------------------
create or replace function membership.members_guard_update()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_treasurer boolean;
  v_self boolean;
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  if membership.is_admin() or membership.has_org_role(old.org_id, array['owner', 'admin']) then
    return new;
  end if;

  v_treasurer := membership.has_org_role(old.org_id, array['treasurer']);
  v_self := old.profile_id is not null and old.profile_id = v_uid;

  if (new.id, new.org_id, new.profile_id, new.email, new.member_no, new.level_id, new.batch, new.created_at)
     is distinct from
     (old.id, old.org_id, old.profile_id, old.email, old.member_no, old.level_id, old.batch, old.created_at) then
    raise exception 'only org owners/admins can change these member fields' using errcode = '42501';
  end if;

  if not v_treasurer
     and (new.status, new.joined_on, new.expires_on) is distinct from (old.status, old.joined_on, old.expires_on) then
    raise exception 'only org officers can change membership status or dates' using errcode = '42501';
  end if;

  if not v_self
     and (new.full_name, new.directory_opt_in, new.directory_fields, new.custom, new.consent_at)
         is distinct from (old.full_name, old.directory_opt_in, old.directory_fields, old.custom, old.consent_at) then
    raise exception 'only the member or org owners/admins can change these member fields' using errcode = '42501';
  end if;

  return new;
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- One page of directory entries (internal: no API role may call it)
-- ---------------------------------------------------------------------------------------------
create or replace function membership.directory_page(
  p_org uuid,
  p_search text,
  p_level uuid,
  p_batch text,
  p_include_contact boolean,
  p_page integer
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with params as (
    select
      nullif(left(btrim(coalesce(p_search, '')), 100), '') as q,
      nullif(left(btrim(coalesce(p_batch, '')), 50), '') as b,
      least(greatest(coalesce(p_page, 1), 1), 1000) as page,
      24 as page_size
  ),
  visible as (
    select m.id, m.full_name, m.member_no, m.joined_on, nullif(btrim(m.batch), '') as batch, m.email,
      m.level_id, m.custom, m.directory_fields as f, l.name as level_name, l.sort_order as level_sort,
      nullif(btrim(p.phone), '') as phone
    from membership.members m
    join membership.membership_levels l on l.org_id = m.org_id and l.id = m.level_id
    left join membership.profiles p on p.id = m.profile_id
    where m.org_id = p_org
      and m.directory_opt_in
      and m.status in ('active', 'grace')
  ),
  matched as (
    select v.*
    from visible v, params
    where (params.q is null
        or v.full_name ilike '%' || replace(replace(replace(params.q, '\', '\\'), '%', '\%'), '_', '\_') || '%')
      and (p_level is null or (v.level_id = p_level and 'level' = any (v.f)))
      and (params.b is null or (lower(v.batch) = lower(params.b) and 'batch' = any (v.f)))
  ),
  page_rows as (
    select matched.*
    from matched, params
    order by lower(matched.full_name), matched.id
    limit (select page_size from params)
    offset ((select page from params) - 1) * (select page_size from params)
  )
  select jsonb_build_object(
    'total', (select count(*) from matched),
    'page', (select page from params),
    'page_size', (select page_size from params),
    'entries', coalesce((
      select jsonb_agg(
        jsonb_strip_nulls(jsonb_build_object(
          'name', r.full_name,
          'level', case when 'level' = any (r.f) then r.level_name end,
          'batch', case when 'batch' = any (r.f) then r.batch end,
          'member_no', case when 'member_no' = any (r.f) then r.member_no end,
          'member_since', case when 'member_since' = any (r.f) then r.joined_on::text end,
          'email', case when p_include_contact and 'email' = any (r.f) then r.email end,
          'phone', case when p_include_contact and 'phone' = any (r.f) then r.phone end,
          'custom', (
            select jsonb_agg(jsonb_build_object('label', cf.label, 'value', btrim(r.custom ->> cf.id::text))
              order by cf.sort_order, cf.label)
            from membership.custom_fields cf
            where cf.org_id = p_org
              and cf.show_in_directory
              and cf.field_type <> 'file'
              and ('custom:' || cf.id::text) = any (r.f)
              and nullif(btrim(r.custom ->> cf.id::text), '') is not null
          )
        ))
        order by lower(r.full_name), r.id
      )
      from page_rows r
    ), '[]'::jsonb),
    'levels', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.level_id, 'name', x.level_name) order by x.level_sort, x.level_name)
      from (select distinct v.level_id, v.level_name, v.level_sort from visible v where 'level' = any (v.f)) x
    ), '[]'::jsonb),
    'batches', coalesce((
      select jsonb_agg(x.batch order by x.batch)
      from (select distinct v.batch from visible v where 'batch' = any (v.f) and v.batch is not null) x
    ), '[]'::jsonb)
  );
$$;

comment on function membership.directory_page(uuid, text, uuid, text, boolean, integer) is
  'MEM-08-5 (internal): one page (24) of opted-in members in good standing with only the values each chose; email/phone only when p_include_contact. Level and batch filters match only members who show that value.';

revoke all on function membership.directory_page(uuid, text, uuid, text, boolean, integer) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- Members-only directory (portal)
-- ---------------------------------------------------------------------------------------------
create or replace function membership.member_directory(
  org_id uuid,
  search text default null,
  level_id uuid default null,
  batch text default null,
  page integer default 1
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (
    membership.has_org_role(member_directory.org_id, array['owner', 'admin', 'treasurer'])
    or membership.is_admin()
    or exists (
      select 1 from membership.members m
      where m.org_id = member_directory.org_id
        and m.profile_id = (select auth.uid())
        and m.status in ('active', 'grace')
    )
  ) then
    raise exception 'only members in good standing and officers can open this directory' using errcode = '42501';
  end if;

  if not exists (
    select 1 from membership.organizations o
    where o.id = member_directory.org_id
      and coalesce((o.settings ->> 'directory_enabled')::boolean, false)
  ) then
    return null;
  end if;

  return membership.directory_page(
    member_directory.org_id, member_directory.search, member_directory.level_id,
    member_directory.batch, true, member_directory.page
  );
end;
$$;

comment on function membership.member_directory(uuid, text, uuid, text, integer) is
  'MEM-08-5: members-only directory of an org (its officers, platform admins and members in good standing). Null when the org has the directory off.';

revoke all on function membership.member_directory(uuid, text, uuid, text, integer) from public, anon;
grant execute on function membership.member_directory(uuid, text, uuid, text, integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- Public directory (no sign-in): no email or phone
-- ---------------------------------------------------------------------------------------------
create or replace function membership.public_directory(
  org_slug text,
  search text default null,
  level_id uuid default null,
  batch text default null,
  page integer default 1
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  select o.id into v_org
  from membership.organizations o
  where o.slug = lower(btrim(public_directory.org_slug))
    and coalesce((o.settings ->> 'directory_enabled')::boolean, false);

  if v_org is null then
    return null;
  end if;

  return membership.directory_page(
    v_org, public_directory.search, public_directory.level_id, public_directory.batch, false, public_directory.page
  );
end;
$$;

comment on function membership.public_directory(text, text, uuid, text, integer) is
  'MEM-08-5: public directory of the org with this slug: opted-in members in good standing, only the values each chose, never email or phone. Null when the org has the directory off or does not exist.';

revoke all on function membership.public_directory(text, text, uuid, text, integer) from public;
grant execute on function membership.public_directory(text, text, uuid, text, integer) to anon, authenticated, service_role;
