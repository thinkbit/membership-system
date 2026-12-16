-- MEM-10-1: officer dashboard KPIs.
--
-- Member counts by status and renewals due are plain counts on membership.members (the same RLS as
-- the members table). Dues collected needs a SUM over possibly thousands of payments, which the
-- Data API cannot do without returning every row, so it gets one small function.
--
-- No new tables. membership.payments keeps its RLS; the function below is SECURITY INVOKER, so RLS
-- still applies inside it, and it also refuses callers who are not finance officers of the org
-- (owner, admin, treasurer) or a platform admin.

-- Sum of CONFIRMED payments of one org whose confirmed_at falls in [period_start, period_end).
-- The app passes Manila month/year boundaries (src/lib/domain/dashboard.ts).
create or replace function membership.dues_collected_centavos(
  org uuid,
  period_start timestamptz,
  period_end timestamptz
)
returns bigint
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  total bigint;
begin
  if org is null
     or not (
       membership.has_org_role(org, array['owner', 'admin', 'treasurer'])
       or (select membership.is_admin())
     ) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  if period_start is null or period_end is null
     or period_end <= period_start
     or period_end - period_start > interval '367 days' then
    raise exception 'invalid period: start must be before end and at most one year apart'
      using errcode = '22023';
  end if;

  select coalesce(sum(p.amount_centavos), 0)::bigint
  into total
  from membership.payments p
  where p.org_id = org
    and p.status = 'confirmed'
    and p.confirmed_at >= period_start
    and p.confirmed_at < period_end;

  return total;
end;
$$;

comment on function membership.dues_collected_centavos(uuid, timestamptz, timestamptz) is
  'MEM-10 dashboard: total centavos of confirmed payments of `org` with confirmed_at in [period_start, period_end). Finance officers and platform admins only.';

revoke all on function membership.dues_collected_centavos(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function membership.dues_collected_centavos(uuid, timestamptz, timestamptz)
  to authenticated, service_role;

-- Keeps the sum fast as payments grow: confirmed payments of one org, by confirmation time.
create index if not exists payments_org_confirmed_at_idx
  on membership.payments (org_id, confirmed_at)
  where status = 'confirmed';

-- Renewals due: active members of one org by expiry date.
create index if not exists members_org_active_expires_on_idx
  on membership.members (org_id, expires_on)
  where status = 'active';
