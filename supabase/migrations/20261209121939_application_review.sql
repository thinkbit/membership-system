-- MEM-04-2 Join & applications: Complete
-- Review queue decisions and auto-approve levels. No new tables.
--
--   membership.allocate_number(org, counter)   internal: the counter upsert next_number() always
--                                              did, without the caller check. next_number() now
--                                              checks the caller and then calls it, so numbers
--                                              still come from one place.
--   membership.decide_application(...)         internal: approves or rejects one submitted
--                                              application in one transaction.
--   membership.review_application(application, decision, notes)
--                                              owners/admins: approve or reject from the queue.
--   trigger applications_auto_approve          a new application for an auto-approve level is
--                                              approved at once; if that fails (level full,
--                                              email already a member, ...) it stays submitted
--                                              in the queue for an officer.
--
-- Approving: the member (status applied -> pending_payment, member_no from the org's counter,
-- custom = the application's answers, consent copied), an open first invoice for the level's dues
-- (invoice_no from the org's counter, period from today in Manila), application approved, one
-- queued outbox email `application.approved` to the applicant, one audit_log row.
-- Rejecting: the reviewer's note is required and saved; no member is created (a member row the
-- application already points at, from older data, moves applied -> rejected); one queued outbox
-- email `application.rejected`, one audit_log row.
--
--   applications.auto_approve_error            why auto-approve failed, shown to officers in the
--                                              queue (set only by the database)
--   trigger applications_before_insert         abuse protection for public submissions: at most
--                                              3 applications per email per org per 24 hours and
--                                              30 per org per 10 minutes (officers are exempt)
--
-- Error codes: 42501 not allowed, 22023 bad decision, AP001 application already decided,
-- AP002 note required to reject, AP003 note too long, AP004 too many applications from this
-- email, AP005 too many applications to this org right now, ML001/ML002 level full/archived
-- (level triggers), 23505 a member with this email already exists in the org.

-- ---------------------------------------------------------------------------------------------
-- 0. Auto-approve failure reason and abuse protection for public submissions
-- ---------------------------------------------------------------------------------------------
alter table membership.applications
  add column auto_approve_error text,
  add constraint applications_auto_approve_error_length
    check (auto_approve_error is null or char_length(auto_approve_error) <= 500);

comment on column membership.applications.auto_approve_error is
  'Why the automatic approval of this application failed (set by trigger applications_auto_approve). Null otherwise.';

create index applications_org_email_created_idx
  on membership.applications (org_id, lower(applicant_email), created_at desc);
create index applications_org_created_idx on membership.applications (org_id, created_at desc);

-- SECURITY DEFINER so the counts see every application (anon cannot read them). Inside it
-- current_user is the owner, so the API role is read from the `role` setting PostgREST sets.
create or replace function membership.applications_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := coalesce(nullif(current_setting('role', true), ''), 'none');
  v_count integer;
begin
  -- Only the database writes the failure reason.
  new.auto_approve_error := null;

  -- Seed data, the service role and SQL editor are not limited, nor are the org's managers.
  if v_role not in ('anon', 'authenticated')
     or membership.has_org_role(new.org_id, array['owner', 'admin']) then
    return new;
  end if;

  select count(*) into v_count
  from membership.applications a
  where a.org_id = new.org_id
    and lower(a.applicant_email) = lower(new.applicant_email)
    and a.created_at > now() - interval '24 hours';
  if v_count >= 3 then
    raise exception 'Too many applications from this email address. Please try again tomorrow.'
      using errcode = 'AP004';
  end if;

  select count(*) into v_count
  from membership.applications a
  where a.org_id = new.org_id
    and a.created_at > now() - interval '10 minutes';
  if v_count >= 30 then
    raise exception 'This organization is receiving many applications right now. Please try again in a few minutes.'
      using errcode = 'AP005';
  end if;

  return new;
end;
$$;

revoke all on function membership.applications_before_insert() from public, anon, authenticated;

create trigger applications_before_insert
  before insert on membership.applications
  for each row execute function membership.applications_before_insert();

-- ---------------------------------------------------------------------------------------------
-- 1. Counters: one internal allocator, next_number() keeps its caller check
-- ---------------------------------------------------------------------------------------------
create or replace function membership.allocate_number(org uuid, counter text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_value bigint;
begin
  if counter not in ('member_no', 'invoice_no', 'receipt_no') then
    raise exception 'unknown counter %', counter using errcode = '22023';
  end if;

  insert into membership.org_counters as c (org_id, name, value)
  values (org, counter, 1)
  on conflict (org_id, name) do update set value = c.value + 1
  returning c.value into v_value;

  return v_value;
end;
$$;

revoke all on function membership.allocate_number(uuid, text) from public, anon, authenticated;

comment on function membership.allocate_number(uuid, text) is
  'Internal. Atomic per-org counter used by next_number() and decide_application(). Not callable by clients.';

create or replace function membership.next_number(org uuid, counter text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
begin
  if counter not in ('member_no', 'invoice_no', 'receipt_no') then
    raise exception 'unknown counter %', counter using errcode = '22023';
  end if;

  -- Signed-in callers must be officers of the org. Calls without a user (service role,
  -- SQL editor, other SECURITY DEFINER functions run by the server) are allowed.
  if (select auth.uid()) is not null
     and not (
       membership.has_org_role(org, array['owner', 'admin', 'treasurer'])
       or membership.is_admin()
     ) then
    raise exception 'not allowed to number records for this organization' using errcode = '42501';
  end if;

  return membership.allocate_number(org, counter);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- 2. Number formats
-- ---------------------------------------------------------------------------------------------
-- Member numbers use the initials of the org name (up to 5), like the seed data:
-- "Sample Alumni Association" -> SAA-00042. Invoices: INV-00042.
create or replace function membership.member_no_prefix(org_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    nullif(left(upper(string_agg(left(w, 1), '' order by ord)), 5), ''),
    'M'
  )
  from regexp_split_to_table(coalesce(org_name, ''), '[^A-Za-z0-9]+') with ordinality as t (w, ord)
  where w <> '';
$$;

-- ---------------------------------------------------------------------------------------------
-- 3. The decision itself (internal)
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

    -- First invoice for the level's dues. Calendar-year orgs bill to 31 December.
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
    values (v_app.org_id, v_member_id, v_invoice_no, v_level.dues_centavos, v_due, v_today, v_period_end, 'open')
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
      'amount_centavos', v_level.dues_centavos,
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
-- 4. Review from the queue: owners and admins of the application's org only
-- ---------------------------------------------------------------------------------------------
create or replace function membership.review_application(application uuid, decision text, notes text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_org uuid;
begin
  select a.org_id into v_org from membership.applications a where a.id = application;
  if v_uid is null or v_org is null
     or not membership.has_org_role(v_org, array['owner', 'admin']) then
    raise exception 'application not found or not allowed' using errcode = '42501';
  end if;

  return membership.decide_application(
    application,
    decision,
    notes,
    v_uid,
    case when decision = 'approve' then 'application.approve' else 'application.reject' end
  );
end;
$$;

revoke all on function membership.review_application(uuid, text, text) from public, anon, authenticated;
grant execute on function membership.review_application(uuid, text, text) to authenticated;

comment on function membership.review_application(uuid, text, text) is
  'Owner/admin: approve or reject a submitted application (note required to reject). Returns {status, member_no, invoice_no, ...}.';

-- ---------------------------------------------------------------------------------------------
-- 5. Auto-approve levels skip the queue
-- ---------------------------------------------------------------------------------------------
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
      raise warning 'auto-approve of application % failed: % %', new.id, sqlstate, sqlerrm;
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

revoke all on function membership.applications_auto_approve() from public, anon, authenticated;

create trigger applications_auto_approve
  after insert on membership.applications
  for each row execute function membership.applications_auto_approve();
