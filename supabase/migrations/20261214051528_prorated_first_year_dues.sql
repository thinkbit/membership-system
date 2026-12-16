-- MEM-03-5 Membership levels: Stretch. Pro-rated first-year dues. No new tables.
--
--   membership.first_year_dues_centavos(dues, level_period, membership_year, join_date)
--       The first invoice amount for a new member. Same rules as firstYearDues() in
--       src/lib/domain/first-year-dues.ts (keep both in sync):
--       - calendar-year org, yearly level: dues x (13 - join month) / 12, the join month counting
--         as a whole month (July -> 6 of 12 months; January -> full dues);
--       - anniversary-year org, yearly level: full dues (the invoice covers join date + 1 year - 1 day);
--       - monthly and lifetime levels: full dues, never pro-rated.
--       Rounding: nearest whole centavo, halves up, in integer maths: (dues x months + 6) / 12.
--   membership.decide_application(...)
--       Replaced: the first invoice (and the approval email) now uses first_year_dues_centavos()
--       instead of the level's full dues. Everything else is unchanged from
--       20261209121939_application_review.sql.
--   membership.public_organizations
--       New last column membership_year, so the public join page can show the pro-rated first
--       invoice. It is an org setting, not personal data.

-- ---------------------------------------------------------------------------------------------
-- 1. The maths
-- ---------------------------------------------------------------------------------------------
create or replace function membership.first_year_dues_centavos(
  dues integer,
  level_period text,
  membership_year text,
  join_date date
)
returns integer
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_months integer;
begin
  if dues is null or dues < 0 then
    raise exception 'dues must be a non-negative number of centavos' using errcode = '22023';
  end if;
  if join_date is null then
    raise exception 'join_date is required' using errcode = '22023';
  end if;

  if level_period = 'year' and membership_year = 'calendar' then
    v_months := 13 - extract(month from join_date)::integer;
    -- bigint: dues x 12 can exceed the integer range for large dues.
    return ((dues::bigint * v_months + 6) / 12)::integer;
  end if;

  return dues;
end;
$$;

revoke all on function membership.first_year_dues_centavos(integer, text, text, date) from public, anon;
grant execute on function membership.first_year_dues_centavos(integer, text, text, date) to authenticated;

comment on function membership.first_year_dues_centavos(integer, text, text, date) is
  'First invoice amount (centavos) for a new member: calendar-year yearly levels pay (13 - join month)/12 of the dues, rounded to the nearest centavo (halves up); everything else pays the full dues. Mirrors firstYearDues() in src/lib/domain/first-year-dues.ts.';

-- ---------------------------------------------------------------------------------------------
-- 2. Approving an application bills the pro-rated first-year dues
-- ---------------------------------------------------------------------------------------------
create or replace function membership.decide_application(
  app_id uuid,
  decision text,
  reviewer_notes text,
  reviewer uuid,
  audit_action text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_app membership.applications%rowtype;
  v_org membership.organizations%rowtype;
  v_level membership.membership_levels%rowtype;
  v_notes text := nullif(btrim(coalesce(reviewer_notes, '')), '');
  v_member_id uuid;
  v_member_no text;
  v_invoice_id uuid;
  v_invoice_no text;
  v_today date := (now() at time zone 'Asia/Manila')::date;
  v_period_end date;
  v_due date := (now() at time zone 'Asia/Manila')::date + 14;
  v_amount integer;
  v_result jsonb;
begin
  if decision not in ('approve', 'reject') then
    raise exception 'decision must be approve or reject' using errcode = '22023';
  end if;
  if v_notes is not null and char_length(v_notes) > 1000 then
    raise exception 'The note must be at most 1000 characters.' using errcode = 'AP003';
  end if;

  select * into v_app from membership.applications a where a.id = app_id for update;
  if not found then
    raise exception 'application not found' using errcode = '42501';
  end if;
  if v_app.status <> 'submitted' then
    raise exception 'This application was already %.', v_app.status using errcode = 'AP001';
  end if;

  select * into v_org from membership.organizations o where o.id = v_app.org_id;
  select * into v_level from membership.membership_levels l
    where l.org_id = v_app.org_id and l.id = v_app.level_id;

  if decision = 'reject' then
    if v_notes is null then
      raise exception 'Add a note saying why the application is rejected.' using errcode = 'AP002';
    end if;

    if v_app.member_id is not null then
      perform set_config('membership.status_reason', 'Application rejected: ' || v_notes, true);
      update membership.members m set status = 'rejected'
        where m.org_id = v_app.org_id and m.id = v_app.member_id and m.status = 'applied';
      perform set_config('membership.status_reason', '', true);
    end if;

    update membership.applications a
      set status = 'rejected', reviewer_id = reviewer, notes = v_notes, decided_at = now()
      where a.id = v_app.id;

    insert into membership.outbox (org_id, to_email, template, payload)
    values (v_app.org_id, v_app.applicant_email, 'application.rejected', jsonb_build_object(
      'org_name', v_org.name,
      'applicant_name', v_app.applicant_name,
      'level_name', v_level.name,
      'reason', v_notes
    ));

    v_result := jsonb_build_object('status', 'rejected');
  else
    -- The member: the row the application already points at (older data), or a new one.
    if v_app.member_id is not null then
      v_member_id := v_app.member_id;
    else
      insert into membership.members (org_id, profile_id, email, full_name, level_id, status, custom, consent_at)
      values (v_app.org_id, v_app.profile_id, lower(v_app.applicant_email), v_app.applicant_name,
              v_app.level_id, 'applied', v_app.answers, v_app.consent_at)
      returning id into v_member_id;
    end if;

    v_member_no := membership.member_no_prefix(v_org.name) || '-'
      || lpad(membership.allocate_number(v_app.org_id, 'member_no')::text, 5, '0');

    perform set_config('membership.status_reason', 'Application approved', true);
    update membership.members m
      set status = 'pending_payment', member_no = v_member_no
      where m.org_id = v_app.org_id and m.id = v_member_id and m.status = 'applied';
    if not found then
      raise exception 'The member for this application is no longer waiting for approval.' using errcode = 'AP001';
    end if;
    perform set_config('membership.status_reason', '', true);

    -- First invoice. Calendar-year orgs bill to 31 December and, for yearly levels, only the months
    -- left in the year (MEM-03-5); anniversary-year orgs bill one full year.
    v_amount := membership.first_year_dues_centavos(
      v_level.dues_centavos, v_level.period, v_org.settings ->> 'membership_year', v_today);
    v_period_end := case v_level.period
      when 'month' then (v_today + interval '1 month' - interval '1 day')::date
      when 'year' then
        case when v_org.settings ->> 'membership_year' = 'calendar'
          then make_date(extract(year from v_today)::int, 12, 31)
          else (v_today + interval '1 year' - interval '1 day')::date
        end
      else null
    end;
    v_invoice_no := 'INV-' || lpad(membership.allocate_number(v_app.org_id, 'invoice_no')::text, 5, '0');

    insert into membership.invoices (org_id, member_id, invoice_no, amount_centavos, due_on, period_start, period_end, status)
    values (v_app.org_id, v_member_id, v_invoice_no, v_amount, v_due, v_today, v_period_end, 'open')
    returning id into v_invoice_id;

    update membership.applications a
      set status = 'approved', member_id = v_member_id, reviewer_id = reviewer, notes = v_notes, decided_at = now()
      where a.id = v_app.id;

    insert into membership.outbox (org_id, to_email, template, payload)
    values (v_app.org_id, v_app.applicant_email, 'application.approved', jsonb_build_object(
      'org_name', v_org.name,
      'applicant_name', v_app.applicant_name,
      'level_name', v_level.name,
      'member_no', v_member_no,
      'invoice_no', v_invoice_no,
      'amount_centavos', v_amount,
      'due_on', v_due
    ));

    v_result := jsonb_build_object(
      'status', 'approved',
      'member_id', v_member_id,
      'member_no', v_member_no,
      'invoice_id', v_invoice_id,
      'invoice_no', v_invoice_no
    );
  end if;

  -- Same row log_audit() would write: actor = the reviewer, or null for the system (auto-approve).
  insert into membership.audit_log (org_id, actor_id, action, target_table, target_id, before, after)
  values (v_app.org_id, reviewer, audit_action, 'applications', v_app.id,
          jsonb_build_object('status', 'submitted'), v_result);

  return v_result;
end;
$$;

revoke all on function membership.decide_application(uuid, text, text, uuid, text) from public, anon, authenticated;

comment on function membership.decide_application(uuid, text, text, uuid, text) is
  'Internal. Approves (member + first invoice + email) or rejects (note + email) one submitted application. Use review_application().';

-- ---------------------------------------------------------------------------------------------
-- 3. Public view: membership_year for the join page (appended column; grants are kept)
-- ---------------------------------------------------------------------------------------------
create or replace view membership.public_organizations as
select
  o.id,
  o.slug,
  o.name,
  o.logo_path,
  o.primary_color,
  coalesce((o.settings ->> 'directory_enabled')::boolean, false) as directory_enabled,
  case when o.settings ->> 'membership_year' = 'calendar' then 'calendar' else 'anniversary' end as membership_year
from membership.organizations o;

comment on view membership.public_organizations is 'Public (anon-readable) fields of organizations.';
