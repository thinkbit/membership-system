-- MEM-07-5: Renewals & reminders, Stretch: the renewals board and its one-click reminders.
--
-- 1. renewal_board_segment(status, level_period, expires_on, lapsed_at, today) -> text
--    The board list a member belongs to on Manila day `today` (pure; mirrors boardSegment() in
--    src/lib/domain/renewals-board.ts, keep both in sync):
--      'due'     active, level not lifetime, expires_on between today and today + 30 days
--      'grace'   status grace
--      'lapsed'  status lapsed and the latest change to lapsed is in today's Manila month
--      null      anyone else
-- 2. renewal_board_members(org, today) -> table: the members of the three lists with their
--    level, expiry date, email and open amount (balance of their open invoices: amount minus
--    confirmed payments). Internal: service role only (no client access).
-- 3. renewal_board_reminder_subject() / renewal_board_reminder_text(): the reminder email as the
--    member reads it (₱ with 2 decimals, dates as '31 Dec 2026'); mirror boardReminderSubject() /
--    boardReminderText().
-- 4. send_renewal_board_reminders(p_org, p_segment) -> integer: owner/admin of the org only
--    (42501 for treasurers, members, platform admins and anyone else; 22023 for an unknown
--    segment). Queues one outbox row (template 'renewal.board_reminder', status queued, address
--    from the member row, never from input) per member in that list today (Manila), and one
--    audit row 'renewals.board_reminder' with the segment and the count. Returns the count.
--
-- No new table. Never edit this file after it is merged; add a new migration instead.

create or replace function membership.renewal_board_segment(
  status text,
  level_period text,
  expires_on date,
  lapsed_at timestamptz,
  today date
)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when status = 'active' then
      case
        when level_period is distinct from 'lifetime'
          and expires_on is not null
          and expires_on between today and today + 30
        then 'due'
      end
    when status = 'grace' then 'grace'
    when status = 'lapsed' then
      case
        when lapsed_at is not null
          and date_trunc('month', (lapsed_at at time zone 'Asia/Manila'))::date = date_trunc('month', today)::date
        then 'lapsed'
      end
  end;
$$;

comment on function membership.renewal_board_segment(text, text, date, timestamptz, date) is
  'MEM-07-5. Renewals board list of a member on Manila day today: due (active, renews, expires today..today+30), grace, lapsed (latest lapse in this Manila month), else null. Mirrors boardSegment().';

create or replace function membership.renewal_board_members(p_org uuid, p_today date)
returns table (
  segment text,
  member_id uuid,
  member_no text,
  full_name text,
  email text,
  level_name text,
  expires_on date,
  open_amount_centavos bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    b.segment,
    b.id,
    b.member_no,
    b.full_name,
    b.email,
    b.level_name,
    b.expires_on,
    coalesce((
      select sum(greatest(
        i.amount_centavos - coalesce((
          select sum(p.amount_centavos)
          from membership.payments p
          where p.org_id = i.org_id and p.invoice_id = i.id and p.status = 'confirmed'
        ), 0),
        0))
      from membership.invoices i
      where i.org_id = b.org_id and i.member_id = b.id and i.status = 'open'
    ), 0)::bigint
  from (
    select
      membership.renewal_board_segment(
        m.status,
        l.period,
        m.expires_on,
        (select max(h.changed_at) from membership.member_status_history h
          where h.org_id = m.org_id and h.member_id = m.id and h.to_status = 'lapsed'),
        p_today
      ) as segment,
      m.id, m.org_id, m.member_no, m.full_name, m.email, l.name as level_name, m.expires_on
    from membership.members m
    join membership.membership_levels l on l.org_id = m.org_id and l.id = m.level_id
    where m.org_id = p_org
      and m.status in ('active', 'grace', 'lapsed')
  ) b
  where b.segment is not null
  order by b.segment, b.expires_on nulls last, b.full_name, b.id;
$$;

comment on function membership.renewal_board_members(uuid, date) is
  'MEM-07-5. Internal (service role only): the members of the renewals board lists of one org on a Manila day, with level, expiry, email and open amount in centavos.';

create or replace function membership.renewal_board_reminder_subject(segment text, org_name text, expires_on date)
returns text
language sql
immutable
set search_path = ''
as $$
  select case segment
    when 'due' then 'Reminder: your ' || org_name || ' membership ends on '
      || coalesce(membership.format_plain_date(expires_on), '—')
    when 'grace' then 'Reminder: your ' || org_name || ' membership is in its grace period'
    when 'lapsed' then 'Your ' || org_name || ' membership has lapsed'
  end;
$$;

comment on function membership.renewal_board_reminder_subject(text, text, date) is
  'MEM-07-5. Subject of a renewals board reminder. Mirrors boardReminderSubject().';

create or replace function membership.renewal_board_reminder_text(
  segment text,
  org_name text,
  member_name text,
  member_no text,
  level_name text,
  expires_on date,
  open_amount_centavos bigint
)
returns text
language sql
immutable
set search_path = ''
as $$
  with parts as (
    select
      'Your ' || level_name || ' membership with ' || org_name
        || coalesce(' (member no. ' || member_no || ')', '') as intro,
      coalesce(membership.format_plain_date(expires_on), '—') as ended
  )
  select
    'Hi ' || member_name || ',' || E'\n\n'
    || case segment
         when 'due' then intro || ' ends on ' || ended || '. Please renew before then to keep it active.'
         when 'grace' then intro || ' ended on ' || ended
           || ' and is now in its grace period. Please renew soon to keep your membership.'
         else intro || ' has lapsed. It ended on ' || ended || '. Renew to have it reinstated.'
       end
    || E'\n\n'
    || case
         when open_amount_centavos > 0 then 'Amount still open: ' || membership.format_php(open_amount_centavos)
           || '. You can pay it from your member page.'
         else 'Contact us if you need your renewal invoice.'
       end
    || E'\n\n' || 'This reminder was sent by ' || org_name || '.'
  from parts;
$$;

comment on function membership.renewal_board_reminder_text(text, text, text, text, text, date, bigint) is
  'MEM-07-5. Text of a renewals board reminder. Mirrors boardReminderText().';

create or replace function membership.send_renewal_board_reminders(p_org uuid, p_segment text)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Manila')::date;
  v_org membership.organizations%rowtype;
  v_member record;
  v_count integer := 0;
begin
  if p_org is null or not membership.has_org_role(p_org, array['owner', 'admin']) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_segment is null or p_segment not in ('due', 'grace', 'lapsed') then
    raise exception 'unknown segment' using errcode = '22023';
  end if;

  select * into v_org from membership.organizations o where o.id = p_org;

  for v_member in
    select * from membership.renewal_board_members(p_org, v_today) b where b.segment = p_segment
  loop
    insert into membership.outbox (org_id, to_email, template, payload)
    values (p_org, v_member.email, 'renewal.board_reminder', jsonb_build_object(
      'segment', p_segment,
      'member_id', v_member.member_id,
      'member_name', v_member.full_name,
      'member_no', v_member.member_no,
      'level_name', v_member.level_name,
      'expires_on', v_member.expires_on,
      'open_amount_centavos', v_member.open_amount_centavos,
      'org_name', v_org.name,
      'subject', membership.renewal_board_reminder_subject(p_segment, v_org.name, v_member.expires_on),
      'text', membership.renewal_board_reminder_text(
        p_segment, v_org.name, v_member.full_name, v_member.member_no, v_member.level_name,
        v_member.expires_on, v_member.open_amount_centavos)
    ));
    v_count := v_count + 1;
  end loop;

  perform membership.log_audit(
    p_org, 'renewals.board_reminder', 'outbox', null, null,
    jsonb_build_object('segment', p_segment, 'run_on', v_today, 'queued', v_count)
  );
  return v_count;
end;
$$;

comment on function membership.send_renewal_board_reminders(uuid, text) is
  'MEM-07-5. Owner/admin: queues one renewals board reminder (outbox, template renewal.board_reminder, address from the member row) per member in the list due/grace/lapsed today (Manila). Audit renewals.board_reminder. Returns the count. 42501 for anyone else, 22023 for an unknown segment.';

-- =============================================================================================
-- Grants (new routines get EXECUTE for anon/authenticated by default privileges)
-- =============================================================================================
revoke all on function membership.renewal_board_segment(text, text, date, timestamptz, date) from public, anon;
revoke all on function membership.renewal_board_members(uuid, date) from public, anon, authenticated;
revoke all on function membership.renewal_board_reminder_subject(text, text, date) from public, anon;
revoke all on function membership.renewal_board_reminder_text(text, text, text, text, text, date, bigint) from public, anon;
revoke all on function membership.send_renewal_board_reminders(uuid, text) from public, anon;
grant execute on function membership.renewal_board_segment(text, text, date, timestamptz, date) to authenticated, service_role;
grant execute on function membership.renewal_board_members(uuid, date) to service_role;
grant execute on function membership.renewal_board_reminder_subject(text, text, date) to authenticated, service_role;
grant execute on function membership.renewal_board_reminder_text(text, text, text, text, text, date, bigint) to authenticated, service_role;
grant execute on function membership.send_renewal_board_reminders(uuid, text) to authenticated, service_role;
