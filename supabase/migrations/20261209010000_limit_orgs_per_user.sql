-- MEM-B01: limit how many organizations one user can create (spam guard once Google sign-in is open).
--
-- organizations.created_by records who called create_organization(). The cap counts those rows, so
-- handing ownership to someone else does not free a slot. Deleting an org does free one: the cap
-- limits live orgs, which is enough for a spam guard (a delete-and-recreate loop leaves nothing behind).

alter table membership.organizations
  add column created_by uuid references membership.profiles (id) on delete set null;

create index organizations_created_by_idx on membership.organizations (created_by);

comment on column membership.organizations.created_by is
  'Profile that created the org via create_organization(). Used for the per-user org cap.';

-- Backfill orgs created before this migration so they count toward the cap: the earliest owner
-- row is the creator (create_organization() inserts it in the same transaction as the org).
update membership.organizations o
set created_by = (
  select r.profile_id
  from membership.org_roles r
  where r.org_id = o.id and r.role = 'owner'
  order by r.created_at, r.profile_id
  limit 1
)
where o.created_by is null;

create or replace function membership.create_organization(org_slug text, org_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_org uuid;
  v_max_orgs constant integer := 5;
begin
  if v_uid is null then
    raise exception 'sign in to create an organization' using errcode = '42501';
  end if;

  -- Serialize concurrent calls by the same user so two requests cannot both pass the count check.
  perform pg_advisory_xact_lock(hashtextextended('membership.create_organization:' || v_uid::text, 0));

  if (select count(*) from membership.organizations o where o.created_by = v_uid) >= v_max_orgs then
    raise exception 'organization limit reached: you can create up to % organizations', v_max_orgs
      using errcode = '54000';
  end if;

  insert into membership.profiles (id, email)
  select u.id, u.email from auth.users u where u.id = v_uid
  on conflict (id) do nothing;

  insert into membership.organizations (slug, name, created_by)
  values (org_slug, org_name, v_uid)
  returning id into v_org;

  insert into membership.org_roles (org_id, profile_id, role)
  values (v_org, v_uid, 'owner');

  return v_org;
end;
$$;

comment on function membership.create_organization(text, text) is
  'Creates an organization owned by the current auth user (at most 5 per user; SQLSTATE 54000 past that). Returns its id.';

-- Org managers may update their org, but not created_by: clearing it would free a slot under the cap.
create or replace function membership.organizations_keep_created_by()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('anon', 'authenticated') and new.created_by is distinct from old.created_by then
    raise exception 'created_by cannot be changed' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger organizations_keep_created_by
  before update on membership.organizations
  for each row execute function membership.organizations_keep_created_by();

revoke all on function membership.organizations_keep_created_by() from public, anon, authenticated;
