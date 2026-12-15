-- MEM-07-2: Renewals & reminders, complete: grace period, auto-lapse and reinstatement.
--
-- 1. The daily renewal job (membership.process_org_renewals()) gets a grace / lapse step that
--    runs before the renewal invoices and reminders, per org, for Manila day run_on:
--      * active member on a level that expires, expires_on before run_on      -> grace
--        reason 'Renewal not paid by the expiry date (<expires_on>)'
--      * grace member whose grace period is over (run_on > expires_on + the org's grace_days)
--                                                                            -> lapsed
--        reason 'Grace period ended (<n> days after expiry on <expires_on>)'
--    A member found more than grace_days after expiry moves active -> grace -> lapsed in the same
--    run (two history rows, the lifecycle trigger never sees active -> lapsed). The grace days
--    come from each org's own settings ->> 'grace_days' (0..365, default 30), read on every run, so
--    changing one org's setting changes when its members lapse and no other org's.
--    Every change goes through the members trigger, so it is in member_status_history with the
--    reason. Idempotent: the member row is locked and re-checked, and a member already in grace
--    or lapsed is never moved again, so a second run on the same day changes nothing.
-- 2. renewal_runs records the counts (moved_to_grace, lapsed); the run result, the audit entry
--    and run_renewals() totals include them.
-- 3. Reinstatement: apply_invoice_to_membership() (used by confirm_payment() and waive_invoice())
--    reactivates a grace or lapsed member who pays their renewal invoice (the invoice whose period
--    starts the day after their expiry) even when that period is already over, e.g. a monthly
--    member who lapsed after a 30-day grace: the membership then restarts today for one level
--    period. The status history reason says "(renewed during grace period)" or
--    "(reinstated after lapse)". Other back-invoices keep the MEM-06 rule (an old period that is
--    already over extends the expiry but does not reactivate).
--
-- Rules in TypeScript (same decisions): src/lib/domain/grace-lapse.ts.

-- =============================================================================================
-- 1. renewal_runs: grace / lapse counts
-- =============================================================================================
alter table membership.renewal_runs
  add column moved_to_grace integer not null default 0,
  add column lapsed integer not null default 0;

alter table membership.renewal_runs drop constraint renewal_runs_counts_nonnegative;
alter table membership.renewal_runs add constraint renewal_runs_counts_nonnegative check (
  invoices_created >= 0 and reminders_queued >= 0 and failures >= 0 and moved_to_grace >= 0 and lapsed >= 0
);

comment on column membership.renewal_runs.moved_to_grace is
  'MEM-07-2: active members moved to grace by this run (expiry passed without a paid renewal).';
comment on column membership.renewal_runs.lapsed is
  'MEM-07-2: grace members moved to lapsed by this run (the org''s grace days ended).';

-- =============================================================================================
-- 2. Pure rules (mirrors of src/lib/domain/grace-lapse.ts; keep both in sync)
-- =============================================================================================

-- The org's grace days from its settings: 0..365, 30 when missing (the settings trigger fills it).
create or replace function membership.org_grace_days(settings jsonb)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case
    when jsonb_typeof(settings -> 'grace_days') = 'number' and settings ->> 'grace_days' ~ '^[0-9]{1,3}$'
      then least((settings ->> 'grace_days')::integer, 365)
    else 30
  end;
$$;

-- Last day of the grace period: the expiry date + grace days. The member lapses the day after.
create or replace function membership.grace_ends_on(expires_on date, grace_days integer)
returns date
language sql
immutable
set search_path = ''
as $$
  select expires_on + greatest(coalesce(grace_days, 30), 0);
$$;

revoke all on function membership.org_grace_days(jsonb) from public;
revoke all on function membership.grace_ends_on(date, integer) from public;
grant execute on function membership.org_grace_days(jsonb) to authenticated, service_role;
grant execute on function membership.grace_ends_on(date, integer) to authenticated, service_role;

comment on function membership.grace_ends_on(date, integer) is
  'MEM-07-2: last day of the grace period (expiry + grace days); the member lapses the next day. Mirrors graceEndsOn().';

-- =============================================================================================
-- 3. process_org_renewals: grace / lapse step + renewal invoices + reminders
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
  v_grace_days integer;
  r record;
  v_status text;
  v_expires date;
  v_period_start date;
  v_invoice membership.invoices%rowtype;
  v_invoice_no text;
  v_days integer;
  v_milestone integer;
  v_reminder_id uuid;
  v_outbox_id uuid;
  v_invoices integer := 0;
  v_reminders integer := 0;
  v_to_grace integer := 0;
  v_lapsed integer := 0;
  v_step_grace integer;
  v_step_lapsed integer;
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
  v_grace_days := membership.org_grace_days(v_org.settings);

  -- ---------------------------------------------------------------------------------------------
  -- Step 1 (MEM-07-2): grace and lapse. Active members past their expiry date move to grace;
  -- grace members past the org's grace days move to lapsed. Lifetime levels never expire.
  -- ---------------------------------------------------------------------------------------------
  for r in
    select m.id, m.expires_on
    from membership.members m
    join membership.membership_levels l on l.org_id = m.org_id and l.id = m.level_id
    where m.org_id = org
      and l.period <> 'lifetime'
      and m.expires_on is not null
      and m.expires_on < run_on
      and (
        m.status = 'active'
        or (m.status = 'grace' and run_on > membership.grace_ends_on(m.expires_on, v_grace_days))
      )
    order by m.expires_on, m.id
  loop
    v_step_grace := 0;
    v_step_lapsed := 0;
    begin
      -- Lock and re-check: a payment may have renewed the member, or another run moved them.
      select m.status, m.expires_on into v_status, v_expires
      from membership.members m
      where m.org_id = org and m.id = r.id
      for update;
      if v_status is null or v_status not in ('active', 'grace') or v_expires is null or v_expires >= run_on then
        continue;
      end if;

      if v_status = 'active' then
        perform set_config(
          'membership.status_reason', 'Renewal not paid by the expiry date (' || v_expires::text || ')', true
        );
        update membership.members m set status = 'grace' where m.org_id = org and m.id = r.id;
        v_status := 'grace';
        v_step_grace := 1;
      end if;

      if v_status = 'grace' and run_on > membership.grace_ends_on(v_expires, v_grace_days) then
        perform set_config(
          'membership.status_reason',
          'Grace period ended (' || v_grace_days || ' days after expiry on ' || v_expires::text || ')',
          true
        );
        update membership.members m set status = 'lapsed' where m.org_id = org and m.id = r.id;
        v_step_lapsed := 1;
      end if;

      perform set_config('membership.status_reason', '', true);
      v_to_grace := v_to_grace + v_step_grace;
      v_lapsed := v_lapsed + v_step_lapsed;
    exception when others then
      -- Rolled back (the reason setting too); recorded with the id and the code only.
      v_failures := v_failures || jsonb_build_array(
        jsonb_build_object('member_id', r.id, 'code', sqlstate, 'step', 'grace_lapse')
      );
      raise warning 'renewals: grace/lapse for member % of org % failed (%)', r.id, org, sqlstate;
    end;
  end loop;

  -- ---------------------------------------------------------------------------------------------
  -- Step 2 (MEM-07-1): renewal invoices and 30/7/0-day reminders (unchanged).
  -- Who is due: active, on a level that expires (not lifetime), expiring today .. today + 30.
  -- ---------------------------------------------------------------------------------------------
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
      perform 1
      from membership.members m
      where m.org_id = org and m.id = r.id and m.status = 'active' and m.expires_on = r.expires_on
      for update;
      if not found then
        continue;
      end if;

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
      v_failures := v_failures || jsonb_build_array(jsonb_build_object('member_id', r.id, 'code', sqlstate));
      raise warning 'renewals: member % of org % failed (%)', r.id, org, sqlstate;
    end;
  end loop;

  insert into membership.renewal_runs
    (org_id, run_on, trigger, run_by, invoices_created, reminders_queued, moved_to_grace, lapsed,
     failures, failure_details)
  values (org, run_on, run_trigger, actor, v_invoices, v_reminders, v_to_grace, v_lapsed,
          jsonb_array_length(v_failures), v_failures)
  returning id into v_run_id;

  v_result := jsonb_build_object(
    'org_id', org,
    'run_id', v_run_id,
    'run_on', run_on,
    'grace_days', v_grace_days,
    'invoices_created', v_invoices,
    'reminders_queued', v_reminders,
    'moved_to_grace', v_to_grace,
    'lapsed', v_lapsed,
    'failures', jsonb_array_length(v_failures)
  );

  if v_invoices > 0 or v_reminders > 0 or v_to_grace > 0 or v_lapsed > 0
     or jsonb_array_length(v_failures) > 0 or run_trigger = 'manual' then
    insert into membership.audit_log (org_id, actor_id, action, target_table, target_id, before, after)
    values (org, actor, 'renewals.run', 'renewal_runs', v_run_id, null, v_result);
  end if;

  return v_result;
end;
$$;

revoke all on function membership.process_org_renewals(uuid, date, text, uuid) from public, anon, authenticated;

comment on function membership.process_org_renewals(uuid, date, text, uuid) is
  'Internal. The renewal job for one org on one Manila day: grace / lapse (MEM-07-2), then renewal invoices + 30/7/0-day reminders. Idempotent. Use run_renewals() or run_org_renewals().';

-- =============================================================================================
-- 4. run_renewals: totals include grace / lapse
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
  v_to_grace integer := 0;
  v_lapsed integer := 0;
  v_failures integer := 0;
  v_failed_orgs integer := 0;
begin
  if (select auth.uid()) is not null then
    raise exception 'not allowed to run the renewal job' using errcode = '42501';
  end if;

  for v_org in select o.id from membership.organizations o order by o.id loop
    begin
      v_one := membership.process_org_renewals(v_org, v_day, 'schedule', null);
      v_orgs := v_orgs + 1;
      v_invoices := v_invoices + (v_one ->> 'invoices_created')::integer;
      v_reminders := v_reminders + (v_one ->> 'reminders_queued')::integer;
      v_to_grace := v_to_grace + (v_one ->> 'moved_to_grace')::integer;
      v_lapsed := v_lapsed + (v_one ->> 'lapsed')::integer;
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
    'moved_to_grace', v_to_grace,
    'lapsed', v_lapsed,
    'failures', v_failures
  );
end;
$$;

revoke all on function membership.run_renewals(date) from public, anon, authenticated;
grant execute on function membership.run_renewals(date) to service_role;

comment on function membership.run_renewals(date) is
  'Daily renewal job for every org (service role / pg_cron): grace / lapse, renewal invoices and reminders. run_on defaults to today in Asia/Manila. Returns totals.';

-- =============================================================================================
-- 5. apply_invoice_to_membership: reinstatement on a renewal payment
-- =============================================================================================
create or replace function membership.apply_invoice_to_membership(inv membership.invoices, reason text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_member membership.members%rowtype;
  v_level_period text;
  v_year text;
  v_today date := (now() at time zone 'Asia/Manila')::date;
  v_after record;
  v_member_no text;
  v_reason text := reason;
begin
  select m.* into v_member
  from membership.members m
  where m.org_id = inv.org_id and m.id = inv.member_id
  for update;

  select l.period into v_level_period
  from membership.membership_levels l
  where l.org_id = v_member.org_id and l.id = v_member.level_id;
  select o.settings ->> 'membership_year' into v_year
  from membership.organizations o where o.id = inv.org_id;

  select * into v_after
  from membership.membership_after_payment(
    v_member.status, v_member.joined_on, v_member.expires_on,
    inv.period_start, inv.period_end, v_level_period, v_year, v_today
  );

  -- MEM-07-2: the renewal invoice of a grace or lapsed member (its period starts the day after
  -- their expiry) always reinstates them. When that period is already over, the membership
  -- restarts today for one level period.
  if v_member.status in ('grace', 'lapsed')
     and v_after.new_status = v_member.status
     and v_level_period is distinct from 'lifetime'
     and v_member.expires_on is not null
     and inv.period_start = v_member.expires_on + 1 then
    select * into v_after
    from membership.membership_after_payment(
      v_member.status, v_member.joined_on, v_member.expires_on,
      v_today, null, v_level_period, v_year, v_today
    );
  end if;

  if v_after.new_status = 'active' and v_member.status = 'grace' then
    v_reason := reason || ' (renewed during grace period)';
  elsif v_after.new_status = 'active' and v_member.status = 'lapsed' then
    v_reason := reason || ' (reinstated after lapse)';
  end if;

  if v_after.new_status <> v_member.status and v_member.member_no is null then
    select membership.member_no_prefix(o.name) || '-'
           || lpad(membership.allocate_number(inv.org_id, 'member_no')::text, 5, '0')
      into v_member_no
    from membership.organizations o where o.id = inv.org_id;
  end if;

  if (v_after.new_status, v_after.new_joined_on, v_after.new_expires_on)
     is distinct from (v_member.status, v_member.joined_on, v_member.expires_on) then
    perform set_config('membership.status_reason', v_reason, true);
    update membership.members m
      set status = v_after.new_status, joined_on = v_after.new_joined_on, expires_on = v_after.new_expires_on,
          member_no = coalesce(m.member_no, v_member_no)
      where m.org_id = v_member.org_id and m.id = v_member.id;
    perform set_config('membership.status_reason', '', true);
  end if;

  return jsonb_build_object(
    'member_id', v_member.id,
    'email', v_member.email,
    'full_name', v_member.full_name,
    'member_no', coalesce(v_member.member_no, v_member_no),
    'status_before', v_member.status,
    'status', v_after.new_status,
    'expires_on_before', v_member.expires_on,
    'expires_on', v_after.new_expires_on
  );
end;
$$;

revoke all on function membership.apply_invoice_to_membership(membership.invoices, text) from public, anon, authenticated;

comment on function membership.apply_invoice_to_membership(membership.invoices, text) is
  'Internal (MEM-06-2, MEM-07-2 reinstatement). Activates / extends the member of a paid or waived invoice using membership_after_payment(); a grace or lapsed member''s renewal invoice always reinstates them.';
