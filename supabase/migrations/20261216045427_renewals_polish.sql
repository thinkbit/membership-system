-- MEM-07-4: Renewals & reminders, polish: plain wording in the status history and readable
-- reminder emails.
--
-- 1. Status history reasons written by the daily job use plain words and dates written as
--    '31 Dec 2026' instead of ISO dates:
--      active -> grace   'Grace period started: renewal not paid by the expiry date, 31 Dec 2026'
--      grace  -> lapsed  'Grace period ended: renewal not paid within 30 days after the expiry
--                         date, 31 Dec 2026' ('1 day'; with 0 grace days: 'Grace period ended:
--                         renewal not paid by the expiry date, 31 Dec 2026 (no grace period)')
--    Payment reasons ('Payment confirmed for invoice INV-00012 (renewed during grace period)') are
--    already plain and do not change.
-- 2. Every renewal.reminder outbox row also carries the email as people read it: `subject` and
--    `text` (and the org's `grace_days` at the time), with the amount in ₱ and 2 decimals ('₱1,500.50') and dates as '31 Dec 2026'. The raw
--    fields (amount_centavos, expires_on, ...) stay for code.
-- 3. Pure helpers, mirrored in TypeScript (keep both in sync):
--      format_plain_date(date)   -> '31 Dec 2026'   (formatPlainDate in src/lib/domain/plain-date.ts)
--      format_php(centavos)      -> '₱1,500.50'     (formatPhp in src/lib/domain/money.ts)
--      grace_started_reason / grace_ended_reason    (src/lib/domain/grace-lapse.ts)
--      renewal_reminder_subject / renewal_reminder_text (src/lib/domain/renewal-reminder-email.ts)
-- process_org_renewals() is the MEM-07-2 version (20261215031721_renewals_grace_lapse.sql) with
-- only the two reasons and the reminder payload changed.
--
-- Never edit this file after it is merged; add a new migration instead.

-- =============================================================================================
-- 1. Pure helpers
-- =============================================================================================
create or replace function membership.format_plain_date(d date)
returns text
language sql
immutable
set search_path = ''
as $$
  -- 'Mon' is always English in to_char (no TM prefix), whatever lc_time is.
  select case when d is null then null else to_char(d, 'FMDD Mon YYYY') end;
$$;

comment on function membership.format_plain_date(date) is
  'MEM-07-4. A date as people read it: 31 Dec 2026, 1 Jan 2027. Mirrors formatPlainDate() in src/lib/domain/plain-date.ts.';

create or replace function membership.format_php(centavos bigint)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when centavos is null then null
    else case when centavos < 0 then '-' else '' end
         || '₱' || to_char(abs(centavos) / 100, 'FM999,999,999,999,990')
         || '.' || lpad((abs(centavos) % 100)::text, 2, '0')
  end;
$$;

comment on function membership.format_php(bigint) is
  'MEM-07-4. Centavos as pesos with 2 decimals: 150050 -> ₱1,500.50. Mirrors formatPhp() in src/lib/domain/money.ts.';

create or replace function membership.grace_started_reason(expires_on date)
returns text
language sql
immutable
set search_path = ''
as $$
  select 'Grace period started: renewal not paid by the expiry date, '
         || membership.format_plain_date(grace_started_reason.expires_on);
$$;

create or replace function membership.grace_ended_reason(grace_days integer, expires_on date)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when grace_ended_reason.grace_days <= 0 then
      'Grace period ended: renewal not paid by the expiry date, '
      || membership.format_plain_date(grace_ended_reason.expires_on) || ' (no grace period)'
    else
      'Grace period ended: renewal not paid within ' || grace_ended_reason.grace_days
      || case when grace_ended_reason.grace_days = 1 then ' day' else ' days' end
      || ' after the expiry date, ' || membership.format_plain_date(grace_ended_reason.expires_on)
  end;
$$;

create or replace function membership.renewal_reminder_subject(org_name text, expires_on date, days_left integer)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when renewal_reminder_subject.days_left <= 0 then
      'Your ' || renewal_reminder_subject.org_name || ' membership ends today, '
      || membership.format_plain_date(renewal_reminder_subject.expires_on)
    else
      'Your ' || renewal_reminder_subject.org_name || ' membership ends on '
      || membership.format_plain_date(renewal_reminder_subject.expires_on)
  end;
$$;

create or replace function membership.renewal_reminder_text(
  org_name text,
  member_name text,
  member_no text,
  level_name text,
  expires_on date,
  days_left integer,
  invoice_no text,
  amount_centavos bigint,
  due_on date,
  grace_days integer
)
returns text
language sql
immutable
set search_path = ''
as $$
  select
    'Hi ' || renewal_reminder_text.member_name || ',' || E'\n\n'
    || 'Your ' || renewal_reminder_text.level_name || ' membership with ' || renewal_reminder_text.org_name
    || coalesce(' (member no. ' || renewal_reminder_text.member_no || ')', '')
    || case
         when renewal_reminder_text.days_left <= 0 then ' ends today, '
         when renewal_reminder_text.days_left = 1 then ' ends tomorrow, '
         else ' ends in ' || renewal_reminder_text.days_left || ' days, on '
       end
    || membership.format_plain_date(renewal_reminder_text.expires_on) || '.' || E'\n\n'
    || 'Renewal invoice ' || renewal_reminder_text.invoice_no || ': '
    || membership.format_php(renewal_reminder_text.amount_centavos)
    || ', due ' || membership.format_plain_date(renewal_reminder_text.due_on) || '.' || E'\n\n'
    || case
         when renewal_reminder_text.grace_days <= 0 then
           'If it is not paid by then, your membership lapses the next day.'
         else
           'If it is not paid by then, your membership moves to a grace period and lapses '
           || renewal_reminder_text.grace_days
           || case when renewal_reminder_text.grace_days = 1 then ' day' else ' days' end
           || ' after the expiry date. Paying the invoice keeps it active.'
       end
    || E'\n\n' || 'This is an automatic reminder from ' || renewal_reminder_text.org_name || '.';
$$;

revoke all on function membership.format_plain_date(date) from public, anon;
revoke all on function membership.format_php(bigint) from public, anon;
revoke all on function membership.grace_started_reason(date) from public, anon;
revoke all on function membership.grace_ended_reason(integer, date) from public, anon;
revoke all on function membership.renewal_reminder_subject(text, date, integer) from public, anon;
revoke all on function membership.renewal_reminder_text(text, text, text, text, date, integer, text, bigint, date, integer)
  from public, anon;

-- =============================================================================================
-- 2. The daily job with the plain reasons and the readable reminder email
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
        perform set_config('membership.status_reason', membership.grace_started_reason(v_expires), true);
        update membership.members m set status = 'grace' where m.org_id = org and m.id = r.id;
        v_status := 'grace';
        v_step_grace := 1;
      end if;

      if v_status = 'grace' and run_on > membership.grace_ends_on(v_expires, v_grace_days) then
        perform set_config('membership.status_reason', membership.grace_ended_reason(v_grace_days, v_expires), true);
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
            'due_on', v_invoice.due_on,
            -- MEM-07-4: the readable email, so any outbox viewer shows ₱500.00 and 31 Dec 2026.
            'grace_days', v_grace_days,
            'subject', membership.renewal_reminder_subject(v_org.name, r.expires_on, v_days),
            'text', membership.renewal_reminder_text(
              v_org.name, r.full_name, r.member_no, r.level_name, r.expires_on, v_days,
              v_invoice.invoice_no, v_invoice.amount_centavos, v_invoice.due_on, v_grace_days
            )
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
  'Internal. The renewal job for one org on one Manila day: grace / lapse (MEM-07-2), then renewal invoices + 30/7/0-day reminders. Idempotent. MEM-07-4: plain status reasons and reminder emails with subject and text. Use run_renewals() or run_org_renewals().';
