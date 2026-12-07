-- MEM-02 / MEM-03: app schema, grants and user roles.
-- Every table of this app lives in the `membership` schema and MUST have RLS enabled.
-- After applying, expose the schema: Supabase Dashboard -> Project Settings -> API -> Exposed schemas.

create schema if not exists membership;

-- PostgREST roles need USAGE to reach the schema. Row access is controlled by RLS policies.
grant usage on schema membership to anon, authenticated, service_role;

-- Future tables/functions/sequences created by migrations get the standard Supabase grants.
-- This is only safe because every table enables RLS (no policy = no rows).
alter default privileges in schema membership
  grant all on tables to anon, authenticated, service_role;
alter default privileges in schema membership
  grant all on routines to anon, authenticated, service_role;
alter default privileges in schema membership
  grant all on sequences to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- user_roles: one row per user. Users without a row are treated as 'member'.
-- ---------------------------------------------------------------------------
create table membership.user_roles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  role text not null check (role in ('admin', 'member')),
  created_at timestamptz not null default now()
);

comment on table membership.user_roles is 'App role per auth user. Missing row = member.';

alter table membership.user_roles enable row level security;

-- Anonymous visitors never need this table.
revoke all on membership.user_roles from anon;
grant select, insert, update, delete on membership.user_roles to authenticated;
grant all on membership.user_roles to service_role;

-- SECURITY DEFINER so policies can check the caller's role without recursive RLS.
-- search_path is pinned and every name is schema-qualified.
create or replace function membership.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from membership.user_roles ur
    where ur.user_id = (select auth.uid())
      and ur.role = 'admin'
  );
$$;

comment on function membership.is_admin() is 'True when the current auth user has role admin. Use in RLS policies.';

revoke all on function membership.is_admin() from public;
grant execute on function membership.is_admin() to anon, authenticated, service_role;

-- A user can read their own row; admins can read all rows.
create policy "user_roles_select_own_or_admin"
  on membership.user_roles for select
  to authenticated
  using (user_id = (select auth.uid()) or (select membership.is_admin()));

-- Only admins can write.
create policy "user_roles_insert_admin"
  on membership.user_roles for insert
  to authenticated
  with check ((select membership.is_admin()));

create policy "user_roles_update_admin"
  on membership.user_roles for update
  to authenticated
  using ((select membership.is_admin()))
  with check ((select membership.is_admin()));

create policy "user_roles_delete_admin"
  on membership.user_roles for delete
  to authenticated
  using ((select membership.is_admin()));
