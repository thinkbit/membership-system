-- MEM-01-3 (Organizations & onboarding: Test): small fixes found in the security check.
--
-- 1. Reserved URL names. The app rejects slugs such as "new", "admin" or "login" (RESERVED_SLUGS in
--    src/lib/domain/organization.ts), but a crafted call to create_organization() skipped that list,
--    so an org could take "/o/new" and never be reachable. New orgs with a reserved slug are now
--    rejected by the database (SQLSTATE 23514). Keep the list in sync with RESERVED_SLUGS (a unit
--    test compares them).
-- 2. The URL name cannot be changed. Settings says so, but owners and admins could PATCH the slug
--    directly through the API, which breaks every shared link, membership card and verify URL.
--    Signed-in and anonymous callers can no longer change it (SQLSTATE 42501).
-- 3. logo_path must point into the org's own folder (<org_id>/<file>). A manager could set it to
--    another org's logo, and the next logo change would then delete that file (Storage lets a user
--    who manages both orgs do so). NOT VALID: existing rows were all written by the app in that
--    format; new and updated rows are checked.

create or replace function membership.organizations_guard_slug()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' and new.slug = any (array[
    'new', 'admin', 'api', 'app', 'auth', 'login', 'logout', 'forbidden',
    'apply', 'verify', 'directory', 'settings', 'support', 'www'
  ]) then
    raise exception 'this URL name is reserved' using errcode = '23514';
  end if;

  if tg_op = 'UPDATE' and current_user in ('anon', 'authenticated') and new.slug is distinct from old.slug then
    raise exception 'the URL name of an organization cannot be changed' using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke all on function membership.organizations_guard_slug() from public, anon, authenticated;

create trigger organizations_guard_slug
  before insert or update on membership.organizations
  for each row execute function membership.organizations_guard_slug();

alter table membership.organizations
  add constraint organizations_logo_path_own_folder check (
    logo_path is null or logo_path ~ ('^' || id::text || '/[^/]+$')
  ) not valid;

comment on constraint organizations_logo_path_own_folder on membership.organizations is
  'Logos live in the org''s own folder of bucket org-logos: <org_id>/<file>.';
