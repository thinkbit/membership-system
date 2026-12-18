-- MEM-SEC: security hardening across the app.
--
-- 1. Rate limits for sign-in and public forms
--    New table membership.rate_limits (platform level, not org-scoped: limits are per visitor
--    across all orgs) and membership.hit_rate_limit(action, client_key). Server code calls the
--    function before it does the work; it counts one attempt and returns false from the 11th
--    attempt in the same one-minute window. The limit per action is fixed here, so a caller cannot
--    choose a higher one:
--      sign_in_code      /login "Email me a sign-in code" (and "Send a new code")
--      sign_in_verify    /login code check
--      sign_in_google    /login "Continue with Google"
--      join              /o/<slug>/join application submit
--      directory_search  /o/<slug>/directory search form
--    client_key is a hex HMAC-SHA256 of the visitor's IP address made on the server
--    (src/lib/rate-limit.ts); raw IP addresses are never stored. Rows older than an hour are
--    deleted on every call. RLS is on with a deny-all policy and no table grants: only the
--    function (SECURITY DEFINER) touches the table.
--
-- 2. RLS audit: membership.verify_rate_limits (MEM-08-3) had RLS on but no policy. It gets an
--    explicit deny-all policy, so every table in the schema has at least one policy
--    (supabase/tests/security_hardening.test.sql checks this for every table, new ones included).
--
-- 3. Storage: bucket org-logos becomes private like the others. Logos are shown through short-lived
--    signed URLs (src/lib/org-logo.ts). Anyone may still read an org's CURRENT logo (it is shown on
--    the public landing, join, verify and directory pages), but no longer list the bucket or read
--    replaced logos; owners and admins of the org read all of their org's files.

-- =============================================================================================
-- 1. Rate limits
-- =============================================================================================
create table membership.rate_limits (
  action text not null,
  key_hash text not null,
  window_start timestamptz not null,
  hits integer not null default 1,
  constraint rate_limits_pkey primary key (action, key_hash, window_start),
  constraint rate_limits_action_format check (action ~ '^[a-z_]{1,32}$'),
  constraint rate_limits_key_hash_format check (key_hash ~ '^[0-9a-f]{64}$'),
  constraint rate_limits_hits_positive check (hits > 0)
);

create index rate_limits_window_start_idx on membership.rate_limits (window_start);

alter table membership.rate_limits enable row level security;
revoke all on table membership.rate_limits from public, anon, authenticated;

create policy rate_limits_no_api_access
  on membership.rate_limits
  as restrictive
  for all
  to public
  using (false)
  with check (false);

comment on table membership.rate_limits is
  'MEM-SEC: attempts per visitor (HMAC of the IP) per action per minute. Written only by hit_rate_limit(); no API access.';

create or replace function membership.hit_rate_limit(action text, client_key text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_limit integer;
  v_window constant interval := interval '1 minute';
  v_window_start timestamptz := date_bin(v_window, now(), timestamptz '2000-01-01 00:00:00+00');
  v_hits integer;
begin
  v_limit := case hit_rate_limit.action
    when 'sign_in_code' then 10
    when 'sign_in_verify' then 10
    when 'sign_in_google' then 10
    when 'join' then 10
    when 'directory_search' then 10
    else null
  end;
  if v_limit is null then
    raise exception 'unknown rate limit action' using errcode = '22023';
  end if;
  if hit_rate_limit.client_key is null or hit_rate_limit.client_key !~ '^[0-9a-f]{64}$' then
    raise exception 'client_key must be a lowercase hex SHA-256 digest' using errcode = '22023';
  end if;

  delete from membership.rate_limits r where r.window_start < now() - interval '1 hour';

  insert into membership.rate_limits as r (action, key_hash, window_start, hits)
  values (hit_rate_limit.action, hit_rate_limit.client_key, v_window_start, 1)
  on conflict (action, key_hash, window_start) do update set hits = r.hits + 1
  returning r.hits into v_hits;

  return v_hits <= v_limit;
end;
$$;

revoke all on function membership.hit_rate_limit(text, text) from public;
grant execute on function membership.hit_rate_limit(text, text) to anon, authenticated, service_role;

comment on function membership.hit_rate_limit(text, text) is
  'MEM-SEC: counts one attempt for (action, client_key) and returns false from the 11th attempt in the same minute. Called by server code only; see src/lib/rate-limit.ts.';

-- =============================================================================================
-- 2. Deny-all policy for the verify page counters (RLS on, no policy before)
-- =============================================================================================
drop policy if exists verify_rate_limits_no_api_access on membership.verify_rate_limits;
create policy verify_rate_limits_no_api_access
  on membership.verify_rate_limits
  as restrictive
  for all
  to public
  using (false)
  with check (false);

-- =============================================================================================
-- 3. org-logos becomes private
-- =============================================================================================
update storage.buckets set public = false where id = 'org-logos';

-- True when `object_name` is the logo an organization currently uses. Lets anonymous visitors
-- create a signed URL for that one file without reading organizations or listing the bucket.
create or replace function membership.is_current_org_logo(object_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select object_name is not null and exists (
    select 1
    from membership.organizations o
    where o.logo_path = object_name
      and o.id = membership.try_uuid(split_part(object_name, '/', 1))
  );
$$;

revoke all on function membership.is_current_org_logo(text) from public;
grant execute on function membership.is_current_org_logo(text) to anon, authenticated, service_role;

comment on function membership.is_current_org_logo(text) is
  'MEM-SEC: true when the org-logos object path is the current logo_path of the org in its first folder. Storage policy helper.';

drop policy if exists "org_logos_select_public" on storage.objects;
drop policy if exists "org_logos_select_current_or_managers" on storage.objects;
create policy "org_logos_select_current_or_managers"
  on storage.objects for select
  to anon, authenticated
  using (
    bucket_id = 'org-logos'
    and (
      membership.is_current_org_logo(name)
      or (
        array_length(storage.foldername(name), 1) = 1
        and membership.has_org_role(membership.try_uuid((storage.foldername(name))[1]), array['owner', 'admin'])
      )
      or (select membership.is_admin())
    )
  );

-- =============================================================================================
-- 4. No personal data in database log lines
-- =============================================================================================
-- applications_auto_approve() (MEM-04-2) logged sqlerrm, which for a unique violation quotes the
-- applicant's email ("Key (org_id, email)=(..., ana@example.com) already exists"). Same function,
-- the warning now carries only the application id and the SQLSTATE.
create or replace function membership.applications_auto_approve()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- member_id is null for every public submission (the insert policy requires it); rows that
  -- already point at a member (seed data, imports) are left alone.
  if new.status = 'submitted' and new.member_id is null and exists (
    select 1 from membership.membership_levels l
    where l.org_id = new.org_id and l.id = new.level_id and l.approval = 'auto'
  ) then
    begin
      perform membership.decide_application(new.id, 'approve', null, null, 'application.auto_approve');
    exception when others then
      -- Level full, email already a member, ...: keep the application (it was submitted), leave
      -- it in the review queue and record why, so officers see the reason on its card.
      -- MEM-SEC: no sqlerrm in the log line (it can quote the applicant's email).
      raise warning 'auto-approve of application % failed (%)', new.id, sqlstate;
      update membership.applications a
        set auto_approve_error = left(
          case
            when sqlstate = '23505' then 'A member with this email address already exists in this organization.'
            when sqlstate in ('ML001', 'ML002') then sqlerrm
            else 'Automatic approval failed (error ' || sqlstate || '). Review it here.'
          end, 500)
        where a.id = new.id;
    end;
  end if;
  return null;
end;
$$;
