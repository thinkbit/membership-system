-- MEM-01-2: officer invitations.
--
--   * membership.org_invites: pending/accepted officer invitations (one pending invite per org + email).
--   * membership.invite_officer(): owner/admin invites an officer. Writes the invite AND one queued
--     outbox row in a single transaction. Nothing ever sends real email.
--   * membership.claim_my_invitations(): the signed-in user's confirmed email picks up its pending
--     invitations and becomes an officer (org_roles row) of each org.
--
-- Clients never write org_invites directly: only the two functions above do.

create table membership.org_invites (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references membership.organizations (id) on delete cascade,
  email text not null,
  role text not null,
  invited_by uuid references membership.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  accepted_by uuid references membership.profiles (id) on delete set null,
  constraint org_invites_email_format check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  constraint org_invites_email_lowercase check (email = lower(email)),
  constraint org_invites_role_check check (role in ('owner', 'admin', 'treasurer')),
  constraint org_invites_accepted_shape check ((accepted_at is null) = (accepted_by is null))
);

-- One pending invitation per org + email (re-inviting updates it). Also serves the org's list.
create unique index org_invites_one_pending_per_email
  on membership.org_invites (org_id, email)
  where accepted_at is null;

create index org_invites_org_created_idx on membership.org_invites (org_id, created_at desc);
-- claim_my_invitations() looks pending invites up by email.
create index org_invites_pending_email_idx on membership.org_invites (email) where accepted_at is null;

comment on table membership.org_invites is
  'Officer invitations. Written only by invite_officer() and claim_my_invitations(); owners and admins of the org can read them.';

alter table membership.org_invites enable row level security;

-- Owners and admins see their org's invitations; platform admins read everything.
-- There are deliberately NO insert/update/delete policies: the SECURITY DEFINER functions write.
create policy "org_invites_select_managers"
  on membership.org_invites for select
  to authenticated
  using (membership.has_org_role(org_id, array['owner', 'admin']) or (select membership.is_admin()));

revoke all on membership.org_invites from anon;
revoke insert, update, delete, truncate on membership.org_invites from authenticated;

-- ---------------------------------------------------------------------------------------------
-- invite_officer: owner/admin invites an officer by email. Returns the invite id.
-- Errors: 42501 not allowed, 22023 invalid role/email, MI001 the person is already an officer.
-- ---------------------------------------------------------------------------------------------
create or replace function membership.invite_officer(org uuid, invitee_email text, invitee_role text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_email text := lower(btrim(coalesce(invitee_email, '')));
  v_org_name text;
  v_org_slug text;
  v_inviter text;
  v_invite uuid;
begin
  if v_uid is null then
    raise exception 'sign in to invite officers' using errcode = '42501';
  end if;

  if invitee_role is null or invitee_role not in ('owner', 'admin', 'treasurer') then
    raise exception 'invalid role' using errcode = '22023';
  end if;

  -- Owners and admins invite; only an owner may invite another owner (same rule as org_roles).
  if not membership.has_org_role(org, array['owner', 'admin'])
     or (invitee_role = 'owner' and not membership.has_org_role(org, array['owner'])) then
    raise exception 'not allowed to invite officers to this organization' using errcode = '42501';
  end if;

  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'invalid email' using errcode = '22023';
  end if;

  if exists (
    select 1
    from membership.org_roles r
    join membership.profiles p on p.id = r.profile_id
    where r.org_id = org and lower(p.email) = v_email
  ) then
    raise exception 'already an officer of this organization' using errcode = 'MI001';
  end if;

  select o.name, o.slug into v_org_name, v_org_slug
  from membership.organizations o
  where o.id = org;

  select coalesce(p.display_name, p.email) into v_inviter
  from membership.profiles p
  where p.id = v_uid;

  insert into membership.org_invites (org_id, email, role, invited_by)
  values (org, v_email, invitee_role, v_uid)
  on conflict (org_id, email) where accepted_at is null
  do update set role = excluded.role, invited_by = excluded.invited_by, created_at = now()
  returning id into v_invite;

  -- The email is only queued. The recipient comes from the validated argument of an authorized officer.
  insert into membership.outbox (org_id, to_email, template, payload, status)
  values (
    org,
    v_email,
    'officer_invite',
    jsonb_build_object(
      'invite_id', v_invite,
      'role', invitee_role,
      'org_name', v_org_name,
      'org_slug', v_org_slug,
      'invited_by', v_inviter
    ),
    'queued'
  );

  return v_invite;
end;
$$;

comment on function membership.invite_officer(uuid, text, text) is
  'Owner/admin invites an officer (admin|treasurer; owner only by an owner). Upserts the pending invite and queues exactly one outbox row (template officer_invite). Returns the invite id.';

-- ---------------------------------------------------------------------------------------------
-- claim_my_invitations: turns the caller's pending invitations into org_roles rows.
-- Uses the CONFIRMED email of the caller, so an invite cannot be claimed by someone else.
-- An existing role in the org is kept (the invite is still marked accepted). Returns invites accepted.
-- ---------------------------------------------------------------------------------------------
create or replace function membership.claim_my_invitations()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_email text;
  v_count integer;
begin
  if v_uid is null then
    raise exception 'sign in to accept invitations' using errcode = '42501';
  end if;

  select lower(u.email) into v_email
  from auth.users u
  where u.id = v_uid and u.email_confirmed_at is not null;

  if v_email is null then
    return 0;
  end if;

  if not exists (
    select 1 from membership.org_invites i where i.email = v_email and i.accepted_at is null
  ) then
    return 0;
  end if;

  insert into membership.profiles (id, email)
  values (v_uid, v_email)
  on conflict (id) do nothing;

  insert into membership.org_roles (org_id, profile_id, role)
  select i.org_id, v_uid, i.role
  from membership.org_invites i
  where i.email = v_email and i.accepted_at is null
  on conflict (org_id, profile_id) do nothing;

  update membership.org_invites i
  set accepted_at = now(), accepted_by = v_uid
  where i.email = v_email and i.accepted_at is null;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

comment on function membership.claim_my_invitations() is
  'Accepts the caller''s pending officer invitations (matched on the confirmed auth email) by inserting org_roles rows. Returns the number accepted.';

revoke all on function membership.invite_officer(uuid, text, text) from public, anon;
revoke all on function membership.claim_my_invitations() from public, anon;
grant execute on function membership.invite_officer(uuid, text, text) to authenticated, service_role;
grant execute on function membership.claim_my_invitations() to authenticated, service_role;
