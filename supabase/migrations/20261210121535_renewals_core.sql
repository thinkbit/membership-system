-- MEM-07-1: Renewals & reminders, core.
--
-- A daily job that, for every org, looks at ACTIVE members on a non-lifetime level whose expiry
-- date is today or within the next 30 days (Asia/Manila calendar), and:
--   1. creates one open renewal invoice per member for the next period (numbered with
--      next_number(org, 'invoice_no'), period_start = expires_on + 1 day, due on the expiry date);
--   2. queues one reminder email in the outbox at 30, 7 and 0 days before expiry.
--
-- Idempotent: an invoice for (member, period_start) is never created twice (any status counts, so
-- a voided or waived renewal is not re-issued), and each reminder milestone is recorded once per
-- (member, expiry date) in membership.renewal_reminders (unique). Running the job again on the same
-- day, or at the same time, creates nothing new. One member's error is recorded and skipped; it
-- does not stop the other members or orgs.
--
-- New tables: renewal_reminders, renewal_runs (officers read; only the functions below write).
-- New functions: renewal_milestone(), renewal_period_end(), process_org_renewals() (internal),
-- run_renewals() (service role / pg_cron, all orgs), run_org_renewals() (officers, one org).
-- Schedule: pg_cron job 'membership-renewals-daily' at 00:05 Asia/Manila (16:05 UTC), only where
-- the pg_cron extension is available (Supabase); elsewhere the migration skips it.

-- =============================================================================================
-- outbox: composite key so org-scoped rows can reference it with (org_id, outbox_id)
-- =============================================================================================
alter table membership.outbox add constraint outbox_org_id_id_key unique (org_id, id);

-- =============================================================================================
-- renewal_reminders: one row per reminder milestone sent for a member's expiry date
-- =============================================================================================
create table membership.renewal_reminders (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references membership.organizations (id) on delete cascade,
  member_id uuid not null,
  expires_on date not null,
  milestone smallint not null,
  days_left smallint not null,
  sent_on date not null,
  invoice_id uuid,
  outbox_id uuid,
  created_at timestamptz not null default now(),
  constraint renewal_reminders_milestone_check check (milestone in (30, 7, 0)),
  constraint renewal_reminders_days_left_check check (days_left between 0 and milestone),
  constraint renewal_reminders_once_per_milestone unique (org_id, member_id, expires_on, milestone),
  constraint renewal_reminders_member_fk foreign key (org_id, member_id)
    references membership.members (org_id, id) on delete cascade,
  constraint renewal_reminders_invoice_fk foreign key (org_id, invoice_id)
    references membership.invoices (org_id, id) on delete set null (invoice_id),
  constraint renewal_reminders_outbox_fk foreign key (org_id, outbox_id)
    references membership.outbox (org_id, id) on delete set null (outbox_id)
);

create index renewal_reminders_org_created_idx on membership.renewal_reminders (org_id, created_at desc);
create index renewal_reminders_org_expires_idx on membership.renewal_reminders (org_id, expires_on);

comment on table membership.renewal_reminders is
  'Renewal reminders queued by the daily job (MEM-07): one per member, expiry date and milestone (30, 7 or 0 days). Written only by membership.process_org_renewals(); officers read.';

alter table membership.renewal_reminders enable row level security;

create policy "renewal_reminders_select_officers"
  on membership.renewal_reminders for select
  to authenticated
  using (
    membership.has_org_role(org_id, array['owner', 'admin', 'treasurer'])
    or (select membership.is_admin())
  );

revoke all on membership.renewal_reminders from anon;
revoke insert, update, delete, truncate on membership.renewal_reminders from authenticated;

-- =============================================================================================
-- renewal_runs: one row per org per job run (what it did, for the Renewals screen)
-- =============================================================================================
create table membership.renewal_runs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references membership.organizations (id) on delete cascade,
  run_on date not null,
  trigger text not null,
  run_by uuid references membership.profiles (id) on delete set null,
  invoices_created integer not null default 0,
  reminders_queued integer not null default 0,
  failures integer not null default 0,
  failure_details jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  constraint renewal_runs_trigger_check check (trigger in ('schedule', 'manual')),
  constraint renewal_runs_counts_nonnegative check (
    invoices_created >= 0 and reminders_queued >= 0 and failures >= 0
  ),
  constraint renewal_runs_failure_details_array check (jsonb_typeof(failure_details) = 'array')
);

create index renewal_runs_org_created_idx on membership.renewal_runs (org_id, created_at desc);

comment on table membership.renewal_runs is
  'One row per org per renewal job run (schedule or manual): counts and failed members (id + SQLSTATE only). Written only by membership.process_org_renewals(); officers read.';

alter table membership.renewal_runs enable row level security;

create policy "renewal_runs_select_officers"
  on membership.renewal_runs for select
  to authenticated
  using (
    membership.has_org_role(org_id, array['owner', 'admin', 'treasurer'])
    or (select membership.is_admin())
  );

revoke all on membership.renewal_runs from anon;
revoke insert, update, delete, truncate on membership.renewal_runs from authenticated;

-- =============================================================================================
-- Pure rules (mirrors of src/lib/domain/renewals.ts; keep both in sync)
-- =============================================================================================

-- The reminder milestone a member is at, from the days left until expiry:
--   30..8 -> 30, 7..1 -> 7, 0 -> 0, anything else (expired, more than 30 days, null) -> null.
-- A daily run hits 30, 7 and 0 exactly; a missed day still sends the milestone that was due
-- (once), never an earlier one that has been overtaken.
create or replace function membership.renewal_milestone(days_left integer)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case
    when days_left is null or days_left < 0 or days_left > 30 then null
    when days_left = 0 then 0
    when days_left <= 7 then 7
    else 30
  end;
$$;

-- Last day of the renewal period that starts on period_start (same rules as the first invoice in
-- decide_application()): month +1 month -1 day; year: 31 December for calendar-year orgs, else
-- +1 year -1 day; lifetime: null.
create or replace function membership.renewal_period_end(period_start date, level_period text, membership_year text)
returns date
language sql
immutable
set search_path = ''
as $$
  select case level_period
    when 'month' then (period_start + interval '1 month' - interval '1 day')::date
    when 'year' then
      case when membership_year = 'calendar'
        then make_date(extract(year from period_start)::integer, 12, 31)
        else (period_start + interval '1 year' - interval '1 day')::date
      end
    else null
  end;
$$;

revoke all on function membership.renewal_milestone(integer) from public;
revoke all on function membership.renewal_period_end(date, text, text) from public;
grant execute on function membership.renewal_milestone(integer) to authenticated, service_role;
grant execute on function membership.renewal_period_end(date, text, text) to authenticated, service_role;

-- =============================================================================================
-- process_org_renewals: the job for one org on one Manila day (internal)
-- =============================================================================================
create or replace function membership.process_org_renewals(
  org uuid,
  run_on date,
  run_trigger text,
  actor uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org membership.organizations%rowtype;
  r record;
  v_period_start date;
  v_invoice membership.invoices%rowtype;
  v_invoice_no text;
  v_days integer;
  v_milestone integer;
  v_reminder_id uuid;
  v_outbox_id uuid;
  v_invoices integer := 0;
  v_reminders integer := 0;
  v_failures jsonb := '[]'::jsonb;
  v_run_id uuid;
  v_result jsonb;
begin
  if run_on is null then
    raise exception 'run_on is required' using errcode = '22023';
  end if;
  if run_trigger not in ('schedule', 'manual') then
    raise exception 'unknown trigger %', run_trigger using errcode = '22023';
  end if;

  select * into v_org from membership.organizations o where o.id = org;
  if not found then
    raise exception 'organization not found' using errcode = 'P0002';
  end if;

  -- Who is due: active, on a level that expires (not lifetime), expiring today .. today + 30.
  -- Archived, suspended, grace, lapsed and not-yet-active members never match.
  for r in
    select m.id, m.email, m.full_name, m.member_no, m.expires_on,
           l.name as level_name, l.dues_centavos, l.period
    from membership.members m
    join membership.membership_levels l on l.org_id = m.org_id and l.id = m.level_id
    where m.org_id = org
      and m.status = 'active'
      and l.period <> 'lifetime'
      and m.expires_on between run_on and run_on + 30
    order by m.expires_on, m.id
  loop
    begin
      -- Lock the member so a second run at the same time waits here, then re-check: the member
      -- may have changed (status, expiry) while we waited.
      perform 1
      from membership.members m
      where m.org_id = org and m.id = r.id and m.status = 'active' and m.expires_on = r.expires_on
      for update;
      if not found then
        continue;
      end if;

      -- 1. Renewal invoice for the next period, unless one already exists (any status: a voided
      --    or waived renewal is an officer's decision and is not re-issued).
      v_period_start := r.expires_on + 1;
      select * into v_invoice
      from membership.invoices i
      where i.org_id = org and i.member_id = r.id and i.period_start = v_period_start
      order by (i.status in ('open', 'paid')) desc, i.created_at desc
      limit 1;

      if not found then
        v_invoice_no := 'INV-' || lpad(membership.next_number(org, 'invoice_no')::text, 5, '0');
        insert into membership.invoices
          (org_id, member_id, invoice_no, amount_centavos, due_on, period_start, period_end, status)
        values (
          org, r.id, v_invoice_no, r.dues_centavos, r.expires_on, v_period_start,
          membership.renewal_period_end(v_period_start, r.period, v_org.settings ->> 'membership_year'),
          'open'
        )
        returning * into v_invoice;
        v_invoices := v_invoices + 1;
      end if;

      -- 2. Reminder at 30, 7 and 0 days, once per milestone, only while the renewal is unpaid.
      v_days := r.expires_on - run_on;
      v_milestone := membership.renewal_milestone(v_days);
      if v_milestone is not null and v_invoice.status = 'open' then
        v_reminder_id := null;
        insert into membership.renewal_reminders
          (org_id, member_id, expires_on, milestone, days_left, sent_on, invoice_id)
        values (org, r.id, r.expires_on, v_milestone, v_days, run_on, v_invoice.id)
        on conflict on constraint renewal_reminders_once_per_milestone do nothing
        returning id into v_reminder_id;

        if v_reminder_id is not null then
          -- Recipient from the member row, never from input.
          insert into membership.outbox (org_id, to_email, template, payload)
          values (org, r.email, 'renewal.reminder', jsonb_build_object(
            'org_name', v_org.name,
            'member_name', r.full_name,
            'member_no', r.member_no,
            'level_name', r.level_name,
            'expires_on', r.expires_on,
            'days_left', v_days,
            'milestone', v_milestone,
            'invoice_no', v_invoice.invoice_no,
            'amount_centavos', v_invoice.amount_centavos,
            'due_on', v_invoice.due_on
          ))
          returning id into v_outbox_id;

          update membership.renewal_reminders rr set outbox_id = v_outbox_id where rr.id = v_reminder_id;
          v_reminders := v_reminders + 1;
        end if;
      end if;
    exception when others then
      -- This member's changes are rolled back (sub-transaction); record the id and the code only.
      v_failures := v_failures || jsonb_build_array(jsonb_build_object('member_id', r.id, 'code', sqlstate));
      raise warning 'renewals: member % of org % failed (%)', r.id, org, sqlstate;
    end;
  end loop;

  insert into membership.renewal_runs
    (org_id, run_on, trigger, run_by, invoices_created, reminders_queued, failures, failure_details)
  values (org, run_on, run_trigger, actor, v_invoices, v_reminders, jsonb_array_length(v_failures), v_failures)
  returning id into v_run_id;

  v_result := jsonb_build_object(
    'org_id', org,
    'run_id', v_run_id,
    'run_on', run_on,
    'invoices_created', v_invoices,
    'reminders_queued', v_reminders,
    'failures', jsonb_array_length(v_failures)
  );

  -- Audit only runs that did something (the daily no-op runs are in renewal_runs).
  if v_invoices > 0 or v_reminders > 0 or jsonb_array_length(v_failures) > 0 or run_trigger = 'manual' then
    insert into membership.audit_log (org_id, actor_id, action, target_table, target_id, before, after)
    values (org, actor, 'renewals.run', 'renewal_runs', v_run_id, null, v_result);
  end if;

  return v_result;
end;
$$;

revoke all on function membership.process_org_renewals(uuid, date, text, uuid) from public, anon, authenticated;

comment on function membership.process_org_renewals(uuid, date, text, uuid) is
  'Internal. The renewal job for one org on one Manila day: renewal invoices + 30/7/0-day reminders, idempotent. Use run_renewals() or run_org_renewals().';

-- =============================================================================================
-- run_renewals: the daily job for every org (service role / pg_cron only)
-- =============================================================================================
create or replace function membership.run_renewals(run_on date default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day date := coalesce(run_on, (now() at time zone 'Asia/Manila')::date);
  v_org uuid;
  v_one jsonb;
  v_orgs integer := 0;
  v_invoices integer := 0;
  v_reminders integer := 0;
  v_failures integer := 0;
  v_failed_orgs integer := 0;
begin
  -- Signed-in users never run the all-org job (officers use run_org_renewals()).
  if (select auth.uid()) is not null then
    raise exception 'not allowed to run the renewal job' using errcode = '42501';
  end if;

  for v_org in select o.id from membership.organizations o order by o.id loop
    begin
      v_one := membership.process_org_renewals(v_org, v_day, 'schedule', null);
      v_orgs := v_orgs + 1;
      v_invoices := v_invoices + (v_one ->> 'invoices_created')::integer;
      v_reminders := v_reminders + (v_one ->> 'reminders_queued')::integer;
      v_failures := v_failures + (v_one ->> 'failures')::integer;
    exception when others then
      v_failed_orgs := v_failed_orgs + 1;
      raise warning 'renewals: org % failed (%)', v_org, sqlstate;
    end;
  end loop;

  return jsonb_build_object(
    'run_on', v_day,
    'organizations', v_orgs,
    'failed_organizations', v_failed_orgs,
    'invoices_created', v_invoices,
    'reminders_queued', v_reminders,
    'failures', v_failures
  );
end;
$$;

revoke all on function membership.run_renewals(date) from public, anon, authenticated;
grant execute on function membership.run_renewals(date) to service_role;

comment on function membership.run_renewals(date) is
  'Daily renewal job for every org (service role / pg_cron). run_on defaults to today in Asia/Manila. Returns totals.';

-- =============================================================================================
-- run_org_renewals: an officer runs today's job for their own org (Renewals screen)
-- =============================================================================================
create or replace function membership.run_org_renewals(org uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null or not membership.has_org_role(org, array['owner', 'admin', 'treasurer']) then
    raise exception 'not allowed to run renewals for this organization' using errcode = '42501';
  end if;

  -- Always today in Manila: officers cannot pick another day.
  return membership.process_org_renewals(org, (now() at time zone 'Asia/Manila')::date, 'manual', v_uid);
end;
$$;

revoke all on function membership.run_org_renewals(uuid) from public, anon;
grant execute on function membership.run_org_renewals(uuid) to authenticated, service_role;

comment on function membership.run_org_renewals(uuid) is
  'Owner/admin/treasurer: run today''s (Asia/Manila) renewal job for one org now. Same result as the daily job; safe to repeat.';

-- =============================================================================================
-- Schedule (Supabase: pg_cron). 00:05 Asia/Manila = 16:05 UTC the day before.
-- =============================================================================================
do $do$
begin
  if exists (select 1 from pg_catalog.pg_available_extensions where name = 'pg_cron') then
    begin
      create extension if not exists pg_cron;
      execute $sql$select cron.schedule('membership-renewals-daily', '5 16 * * *', 'select membership.run_renewals()')$sql$;
    exception when others then
      raise notice 'pg_cron not usable here (%); schedule membership.run_renewals() another way', sqlstate;
    end;
  else
    raise notice 'pg_cron not available; schedule membership.run_renewals() another way';
  end if;
end;
$do$;
