-- MEM-10-2: officer dashboard reports.
--
-- Three small read-only functions, so the dashboard never loads member, history or invoice rows
-- into the browser:
--   * membership.dashboard_member_flow(org, as_of)  new vs lapsed members per Manila month, last 12
--   * membership.dashboard_retention(org, as_of)    renewed / due to renew in the last 12 months
--   * membership.dashboard_dues_ageing(org, as_of)  overdue open invoices in 0-30 / 31-60 / 60+ days
--
-- All three are SECURITY INVOKER (RLS on members, member_status_history and invoices still applies)
-- and also refuse anyone who is not an officer of the org (owner, admin, treasurer) or a platform
-- admin, like membership.dues_collected_centavos() from MEM-10-1. `as_of` is a Manila calendar day
-- and defaults to today in Asia/Manila; the app leaves it out, the SQL tests pin it.
--
-- No new tables. The rules are mirrored in src/lib/domain/reports.ts (unit tests).

create or replace function membership.dashboard_assert_viewer(org uuid)
returns void
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if org is null
     or not (
       membership.has_org_role(org, array['owner', 'admin', 'treasurer'])
       or (select membership.is_admin())
     ) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
end;
$$;

comment on function membership.dashboard_assert_viewer(uuid) is
  'MEM-10-2: raises 42501 unless the caller is an officer (owner, admin, treasurer) of `org` or a platform admin.';

revoke all on function membership.dashboard_assert_viewer(uuid) from public, anon;
grant execute on function membership.dashboard_assert_viewer(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- New vs lapsed members per Manila month: the 12 months ending with the month of `as_of`.
--   new    = members whose joined_on (a Manila date, set on the first payment) is in the month,
--            up to and including as_of
--   lapsed = distinct members with a status change grace -> lapsed (any from_status, but not the
--            initial row written when a member is created) whose changed_at, in Manila time, is in
--            the month, up to and including as_of
-- Always returns 12 rows, oldest first; months without changes have zeros.
-- ---------------------------------------------------------------------------------------------
create or replace function membership.dashboard_member_flow(org uuid, as_of date default null)
returns table (month date, new_members integer, lapsed_members integer)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_today date := coalesce(as_of, (now() at time zone 'Asia/Manila')::date);
  v_first date := (date_trunc('month', v_today) - interval '11 months')::date;
begin
  perform membership.dashboard_assert_viewer(org);

  return query
  with months as (
    select gs::date as month
    from generate_series(v_first::timestamp, date_trunc('month', v_today), interval '1 month') gs
  ),
  joined as (
    select date_trunc('month', m.joined_on::timestamp)::date as month, count(*)::integer as n
    from membership.members m
    where m.org_id = org
      and m.joined_on >= v_first
      and m.joined_on <= v_today
    group by 1
  ),
  lapsed as (
    select date_trunc('month', h.changed_at at time zone 'Asia/Manila')::date as month,
           count(distinct h.member_id)::integer as n
    from membership.member_status_history h
    where h.org_id = org
      and h.to_status = 'lapsed'
      and h.from_status is not null
      and h.changed_at >= (v_first::timestamp at time zone 'Asia/Manila')
      and h.changed_at < ((v_today + 1)::timestamp at time zone 'Asia/Manila')
    group by 1
  )
  select mo.month, coalesce(j.n, 0), coalesce(l.n, 0)
  from months mo
  left join joined j on j.month = mo.month
  left join lapsed l on l.month = mo.month
  order by mo.month;
end;
$$;

comment on function membership.dashboard_member_flow(uuid, date) is
  'MEM-10-2 dashboard: new (joined_on) and lapsed (status history -> lapsed) members per Asia/Manila month, the 12 months ending with the month of as_of (default today in Manila). Officers and platform admins only.';

revoke all on function membership.dashboard_member_flow(uuid, date) from public, anon;
grant execute on function membership.dashboard_member_flow(uuid, date) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- Retention over the 12 months before as_of: renewed members / members due to renew.
--   window       = [as_of - 12 months, as_of - 1 day] (Manila dates)
--   a term ends  = the period_end of a paid or waived invoice, or a member's current expires_on
--                  (members imported without invoices); lifetime levels have neither
--   due          = distinct members with a term that ended in the window (any status except
--                  applied / pending_payment / rejected)
--   renewed      = due members whose LATEST term ending in the window is followed by a paid or
--                  waived invoice whose period starts the next day (paid early, on time, in grace,
--                  or when reinstated after lapsing)
-- Members still in their grace period count as due and not (yet) renewed.
-- ---------------------------------------------------------------------------------------------
create or replace function membership.dashboard_retention(org uuid, as_of date default null)
returns table (window_start date, window_end date, due_members integer, renewed_members integer)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_today date := coalesce(as_of, (now() at time zone 'Asia/Manila')::date);
  v_start date := (v_today - interval '12 months')::date;
  v_end date := v_today - 1;
begin
  perform membership.dashboard_assert_viewer(org);

  return query
  with terms as (
    select i.member_id, i.period_end as ended_on
    from membership.invoices i
    where i.org_id = org
      and i.status in ('paid', 'waived')
      and i.period_end between v_start and v_end
    union
    select m.id, m.expires_on
    from membership.members m
    where m.org_id = org
      and m.status not in ('applied', 'pending_payment', 'rejected')
      and m.expires_on between v_start and v_end
  ),
  latest as (
    select t.member_id, max(t.ended_on) as ended_on
    from terms t
    group by t.member_id
  )
  select
    v_start,
    v_end,
    count(*)::integer,
    count(*) filter (
      where exists (
        select 1
        from membership.invoices r
        where r.org_id = org
          and r.member_id = l.member_id
          and r.status in ('paid', 'waived')
          and r.period_start = l.ended_on + 1
      )
    )::integer
  from latest l;
end;
$$;

comment on function membership.dashboard_retention(uuid, date) is
  'MEM-10-2 dashboard: members whose membership ended in the 12 months before as_of (due) and how many of them paid or were waived the next period (renewed). Officers and platform admins only.';

revoke all on function membership.dashboard_retention(uuid, date) from public, anon;
grant execute on function membership.dashboard_retention(uuid, date) to authenticated, service_role;

-- ---------------------------------------------------------------------------------------------
-- Dues ageing: open invoices whose due date is before as_of, by days overdue (as_of - due_on):
--   '0-30' = 1 to 30 days, '31-60' = 31 to 60 days, 'over-60' = 61 days or more.
-- Always returns the three buckets in that order (zeros when empty). Paid, waived and void
-- invoices and invoices due today or later are not overdue.
-- ---------------------------------------------------------------------------------------------
create or replace function membership.dashboard_dues_ageing(org uuid, as_of date default null)
returns table (bucket text, invoice_count integer, total_centavos bigint)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_today date := coalesce(as_of, (now() at time zone 'Asia/Manila')::date);
begin
  perform membership.dashboard_assert_viewer(org);

  return query
  with buckets (bucket, sort) as (
    values ('0-30', 1), ('31-60', 2), ('over-60', 3)
  ),
  overdue as (
    select
      case
        when v_today - i.due_on <= 30 then '0-30'
        when v_today - i.due_on <= 60 then '31-60'
        else 'over-60'
      end as bucket,
      i.amount_centavos
    from membership.invoices i
    where i.org_id = org
      and i.status = 'open'
      and i.due_on < v_today
  )
  select b.bucket, count(o.bucket)::integer, coalesce(sum(o.amount_centavos), 0)::bigint
  from buckets b
  left join overdue o on o.bucket = b.bucket
  group by b.bucket, b.sort
  order by b.sort;
end;
$$;

comment on function membership.dashboard_dues_ageing(uuid, date) is
  'MEM-10-2 dashboard: count and centavos of overdue open invoices of `org` in buckets 0-30 (1-30 days), 31-60 and over-60 days past due_on, as of as_of (default today in Manila). Officers and platform admins only.';

revoke all on function membership.dashboard_dues_ageing(uuid, date) from public, anon;
grant execute on function membership.dashboard_dues_ageing(uuid, date) to authenticated, service_role;

-- New members per month: members of one org by joined date.
create index if not exists members_org_joined_on_idx
  on membership.members (org_id, joined_on)
  where joined_on is not null;

-- Retention: paid or waived invoices of one org by period end / start.
create index if not exists invoices_org_settled_period_end_idx
  on membership.invoices (org_id, period_end)
  where status in ('paid', 'waived');
create index if not exists invoices_org_member_settled_period_start_idx
  on membership.invoices (org_id, member_id, period_start)
  where status in ('paid', 'waived');
