-- Checks for MEM-04-3 (join & applications: Test): what an approval creates, and who can reach
-- applications (migrations 20261209094153, 20261209121939).
--   * approval creates the member from the application (name, lowercased email, level, answers,
--     consent, linked account) and a first invoice whose amount and period follow the level:
--     monthly, yearly (anniversary org), yearly (calendar org: to 31 December), lifetime (no end),
--     free (₱0.00)
--   * the auto-approve path: a public join for an auto level is approved by the system (no
--     reviewer, audit action application.auto_approve, actor null) with the same member, invoice
--     and email as a manual approval
--   * a signed-out visitor can submit for an active level but cannot read any application back
--     (not even with INSERT ... RETURNING), nor the member, invoice or email it created
--   * an Org A admin sees only Org A applications, a treasurer sees none, a platform admin reads
--     every org's applications but cannot approve, reject or change one
--   * joining with an email that is already a member saves the application exactly like a new
--     email (no error, nothing readable), creates no second member and sends no email
-- Run with: bash supabase/tests/run.sh applications_approval (local throwaway Postgres only).
-- Runs in one transaction and rolls back.
--
-- Org A = sample-alumni (a..01, "Sample Alumni Association", calendar year): auto Regular c..11
-- (₱500/year), review Associate c..13, review Lifetime c..14 (₱5,000 lifetime).
-- Org B = sample-cycling (a..02, "Sample Cycling Club", anniversary year): auto Monthly Rider c..21
-- (₱150/month), auto Annual Rider c..22 (₱1,500/year), review Junior c..23 (free).
-- Seed actors: Org A owner b..01, treasurer b..02, member b..05; Org B owner b..03.
-- Added here: Org A admin b..07, platform admin b..09, signed-in visitor b..0a.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned

begin;

create schema tests;
grant usage on schema tests to anon, authenticated;

create function tests.expect_error(stmt text, code text, label text) returns text
language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    if sqlstate = code then
      return 'PASS: ' || label || ' (' || sqlstate || ')';
    end if;
    raise exception 'FAIL: % -> unexpected error % %', label, sqlstate, sqlerrm;
  end;
  raise exception 'FAIL: % -> statement succeeded, expected %', label, code;
end;
$$;

create function tests.expect_ok(stmt text, label text) returns text
language plpgsql as $$
begin
  execute stmt;
  return 'PASS: ' || label;
exception when others then
  raise exception 'FAIL: % -> % %', label, sqlstate, sqlerrm;
end;
$$;

create function tests.expect_count(stmt text, expected bigint, label text) returns text
language plpgsql as $$
declare
  n bigint;
begin
  execute stmt into n;
  if n is distinct from expected then
    raise exception 'FAIL: % -> got %, expected %', label, n, expected;
  end if;
  return 'PASS: ' || label || ' (' || n || ')';
end;
$$;

-- Rows changed by an UPDATE run as the current role (0 when RLS hides the row).
create function tests.rows_updated(stmt text) returns bigint
language plpgsql as $$
declare
  n bigint;
begin
  execute stmt;
  get diagnostics n = row_count;
  return n;
end;
$$;

grant execute on all functions in schema tests to anon, authenticated;

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change)
select '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email, '', now(),
  '{}'::jsonb, '{}'::jsonb, now(), now(), '', '', '', ''
from (values
  ('b0000000-0000-4000-8000-000000000007'::uuid, 'alumni.admin@example.com'),
  ('b0000000-0000-4000-8000-000000000009'::uuid, 'platform.support@example.com'),
  ('b0000000-0000-4000-8000-00000000000a'::uuid, 'signed.in.visitor@example.com')
) as u (id, email);
insert into membership.org_roles (org_id, profile_id, role)
values ('a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000007', 'admin');
insert into membership.user_roles (user_id, role) values ('b0000000-0000-4000-8000-000000000009', 'admin');

-- Review-level fixtures in both orgs (the trigger leaves them submitted).
insert into membership.applications (id, org_id, applicant_name, applicant_email, level_id, answers, consent_at, privacy_notice_version)
values
  ('e2000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-000000000001', 'Lifetime Applicant', 'Lifetime.Applicant@Example.com',
   'c0000000-0000-4000-8000-000000000014', '{"d0000000-0000-4000-8000-000000000011": "BS Physics"}', now(), '2026-12-v1'),
  ('e2000000-0000-4000-8000-0000000000a2', 'a0000000-0000-4000-8000-000000000001', 'Associate Applicant', 'associate.applicant@example.com',
   'c0000000-0000-4000-8000-000000000013', '{}', now(), '2026-12-v1'),
  ('e2000000-0000-4000-8000-0000000000b1', 'a0000000-0000-4000-8000-000000000002', 'Junior Rider', 'junior.rider@example.com',
   'c0000000-0000-4000-8000-000000000023', '{}', now(), '2026-12-v1'),
  ('e2000000-0000-4000-8000-0000000000b2', 'a0000000-0000-4000-8000-000000000002', 'Junior Rider Two', 'junior.rider.two@example.com',
   'c0000000-0000-4000-8000-000000000023', '{}', now(), '2026-12-v1');

create temp table totals as
select (select count(*) from membership.applications) as all_apps,
       (select count(*) from membership.applications where org_id = 'a0000000-0000-4000-8000-000000000001') as org_a_apps,
       (select count(*) from membership.members) as members,
       (select count(*) from membership.outbox) as outbox,
       (select email from membership.members where org_id = 'a0000000-0000-4000-8000-000000000001'
          and status = 'active' order by email limit 1) as existing_email;
grant select on totals to anon, authenticated;
select tests.expect_count($$select count(*) from totals where all_apps > org_a_apps and org_a_apps > 0 and existing_email is not null$$,
  1, 'fixtures: applications in both orgs and an active Org A member');

\echo '== 1. Approval creates the member and the first invoice'
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000007', false) \g /dev/null
select tests.expect_ok($$select membership.review_application('e2000000-0000-4000-8000-0000000000a1', 'approve')$$,
  'the Org A admin approves a lifetime application');
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000003', false) \g /dev/null
select tests.expect_ok($$select membership.review_application('e2000000-0000-4000-8000-0000000000b1', 'approve')$$,
  'the Org B owner approves a free Junior application');
reset role;

select tests.expect_count($$select count(*) from membership.members m
  where m.org_id = 'a0000000-0000-4000-8000-000000000001' and m.email = 'lifetime.applicant@example.com'
    and m.full_name = 'Lifetime Applicant' and m.level_id = 'c0000000-0000-4000-8000-000000000014'
    and m.status = 'pending_payment' and m.member_no like 'SAA-%' and m.profile_id is null
    and m.custom = '{"d0000000-0000-4000-8000-000000000011": "BS Physics"}' and m.consent_at is not null$$,
  1, 'member: name, lowercased email, level, pending_payment, SAA- number, answers, consent');
select tests.expect_count($$select count(*) from membership.invoices i join membership.members m on m.id = i.member_id
  where m.email = 'lifetime.applicant@example.com' and i.status = 'open' and i.amount_centavos = 500000
    and i.period_start = (now() at time zone 'Asia/Manila')::date and i.period_end is null
    and i.due_on = (now() at time zone 'Asia/Manila')::date + 14$$,
  1, 'lifetime: one open ₱5,000.00 invoice with no end date, due in 14 days');
select tests.expect_count($$select count(*) from membership.invoices i join membership.members m on m.id = i.member_id
  where m.email = 'junior.rider@example.com' and m.member_no like 'SCC-%' and i.status = 'open' and i.amount_centavos = 0
    and i.period_end = ((now() at time zone 'Asia/Manila')::date + interval '1 year' - interval '1 day')::date$$,
  1, 'free yearly level in an anniversary org: a ₱0.00 invoice for one year from today');

\echo '== 2. The auto-approve path (signed-out visitor, auto levels)'
select set_config('request.jwt.claim.sub', '', false) \g /dev/null
set role anon;
select tests.expect_ok($$insert into membership.applications (org_id, applicant_name, applicant_email, level_id, consent_at, privacy_notice_version)
  values ('a0000000-0000-4000-8000-000000000002', 'Monthly Joiner', 'Monthly.Joiner@Example.com',
          'c0000000-0000-4000-8000-000000000021', now(), '2026-12-v1')$$, 'anon joins the monthly auto level');
select tests.expect_ok($$insert into membership.applications (org_id, applicant_name, applicant_email, level_id, consent_at, privacy_notice_version)
  values ('a0000000-0000-4000-8000-000000000002', 'Annual Joiner', 'annual.joiner@example.com',
          'c0000000-0000-4000-8000-000000000022', now(), '2026-12-v1')$$, 'anon joins the yearly auto level');
select tests.expect_ok($$insert into membership.applications (org_id, applicant_name, applicant_email, level_id, consent_at, privacy_notice_version)
  values ('a0000000-0000-4000-8000-000000000001', 'Regular Joiner', 'regular.joiner@example.com',
          'c0000000-0000-4000-8000-000000000011', now(), '2026-12-v1')$$, 'anon joins Org A''s yearly auto level');
reset role;

select tests.expect_count($$select count(*) from membership.applications a join membership.members m on m.id = a.member_id
  where a.applicant_email in ('Monthly.Joiner@Example.com', 'annual.joiner@example.com', 'regular.joiner@example.com')
    and a.status = 'approved' and a.reviewer_id is null and a.decided_at is not null and a.auto_approve_error is null
    and m.status = 'pending_payment' and m.email = lower(a.applicant_email)$$,
  3, 'all three are approved at once by the system (no reviewer), each with a pending_payment member');
select tests.expect_count($$select count(*) from membership.invoices i join membership.members m on m.id = i.member_id
  where m.email = 'monthly.joiner@example.com' and i.amount_centavos = 15000 and i.status = 'open'
    and i.period_end = ((now() at time zone 'Asia/Manila')::date + interval '1 month' - interval '1 day')::date$$,
  1, 'monthly: ₱150.00 for one month from today');
select tests.expect_count($$select count(*) from membership.invoices i join membership.members m on m.id = i.member_id
  where m.email = 'annual.joiner@example.com' and i.amount_centavos = 150000
    and i.period_end = ((now() at time zone 'Asia/Manila')::date + interval '1 year' - interval '1 day')::date$$,
  1, 'yearly, anniversary org: ₱1,500.00 for one year from today');
select tests.expect_count($$select count(*) from membership.invoices i join membership.members m on m.id = i.member_id
  where m.email = 'regular.joiner@example.com' and i.amount_centavos = membership.first_year_dues_centavos(50000, 'year', 'calendar', (now() at time zone 'Asia/Manila')::date)
    and i.period_end = make_date(extract(year from (now() at time zone 'Asia/Manila'))::int, 12, 31)$$,
  1, 'yearly, calendar org: ₱500.00 pro-rated (MEM-03-5) to 31 December');
select tests.expect_count($$select count(*) from membership.audit_log l join membership.applications a on a.id = l.target_id
  where a.applicant_email in ('Monthly.Joiner@Example.com', 'annual.joiner@example.com', 'regular.joiner@example.com')
    and l.action = 'application.auto_approve' and l.actor_id is null$$,
  3, 'each has one audit row application.auto_approve with no actor');
select tests.expect_count($$select count(*) from membership.outbox o
  where o.to_email in ('Monthly.Joiner@Example.com', 'annual.joiner@example.com', 'regular.joiner@example.com')
    and o.template = 'application.approved' and o.status = 'queued' and o.payload ? 'member_no' and o.payload ? 'invoice_no'$$,
  3, 'each gets one queued approval email with member and invoice numbers');

set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-00000000000a', false) \g /dev/null
select tests.expect_ok($$insert into membership.applications (org_id, profile_id, applicant_name, applicant_email, level_id, consent_at, privacy_notice_version)
  values ('a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-00000000000a', 'Signed In Visitor',
          'signed.in.visitor@example.com', 'c0000000-0000-4000-8000-000000000012', now(), '2026-12-v1')$$,
  'a signed-in visitor joins an auto level with their own account');
select tests.expect_count($$select count(*) from membership.applications$$, 1, 'they see only their own application');
reset role;
select tests.expect_count($$select count(*) from membership.members
  where email = 'signed.in.visitor@example.com' and profile_id = 'b0000000-0000-4000-8000-00000000000a'$$,
  1, 'their member row is linked to their account');

\echo '== 3. Signed-out visitor: can submit, cannot read back'
select set_config('request.jwt.claim.sub', '', false) \g /dev/null
set role anon;
select tests.expect_ok($$insert into membership.applications (org_id, applicant_name, applicant_email, level_id, consent_at, privacy_notice_version)
  values ('a0000000-0000-4000-8000-000000000001', 'Quiet Applicant', 'quiet.applicant@example.com',
          'c0000000-0000-4000-8000-000000000013', now(), '2026-12-v1')$$, 'anon submits for an active review level');
select tests.expect_error($$insert into membership.applications (org_id, applicant_name, applicant_email, level_id, consent_at, privacy_notice_version)
  values ('a0000000-0000-4000-8000-000000000001', 'Curious Applicant', 'curious.applicant@example.com',
          'c0000000-0000-4000-8000-000000000013', now(), '2026-12-v1') returning id$$,
  '42501', 'anon cannot read the new row back with INSERT ... RETURNING');
select tests.expect_error($$select count(*) from membership.applications$$, '42501', 'anon cannot read applications at all');
select tests.expect_error($$select count(*) from membership.members$$, '42501', 'anon cannot read members');
select tests.expect_error($$select count(*) from membership.invoices$$, '42501', 'anon cannot read invoices');
select tests.expect_error($$select count(*) from membership.outbox$$, '42501', 'anon cannot read the outbox');
select tests.expect_error($$select membership.review_application('e2000000-0000-4000-8000-0000000000a2', 'approve')$$,
  '42501', 'anon cannot approve');
reset role;
select tests.expect_count($$select count(*) from membership.applications where applicant_email = 'quiet.applicant@example.com' and status = 'submitted'$$,
  1, 'the submitted application was saved');

\echo '== 4. Officers and the platform admin'
-- Expected counts, taken as the superuser (RLS off).
create temp table expected as
select (select count(*) from membership.applications) as all_apps,
       (select count(*) from membership.applications where org_id = 'a0000000-0000-4000-8000-000000000001') as org_a_apps;
grant select on expected to authenticated;
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000007', false) \g /dev/null
select tests.expect_count($$select count(*) from membership.applications$$,
  (select org_a_apps from expected), 'the Org A admin sees every Org A application');
select tests.expect_count($$select count(*) from membership.applications where org_id <> 'a0000000-0000-4000-8000-000000000001'$$,
  0, 'and no application of another org');
select tests.expect_error($$select membership.review_application('e2000000-0000-4000-8000-0000000000b2', 'approve')$$,
  '42501', 'the Org A admin cannot approve an Org B application');
select tests.expect_count($$select tests.rows_updated('update membership.applications set notes = ''x'' where id = ''e2000000-0000-4000-8000-0000000000b2''')$$,
  0, 'nor change it directly');

select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
select tests.expect_count($$select count(*) from membership.applications$$, 0, 'the treasurer sees no application');
select tests.expect_error($$select membership.review_application('e2000000-0000-4000-8000-0000000000a2', 'reject', 'no')$$,
  '42501', 'the treasurer cannot reject');
select tests.expect_count($$select tests.rows_updated('update membership.applications set status = ''approved'' where id = ''e2000000-0000-4000-8000-0000000000a2''')$$,
  0, 'the treasurer cannot approve by a direct update');

select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000009', false) \g /dev/null
select tests.expect_count($$select count(*) from membership.applications$$,
  (select all_apps from expected), 'the platform admin reads the applications of every org');
select tests.expect_error($$select membership.review_application('e2000000-0000-4000-8000-0000000000a2', 'approve')$$,
  '42501', 'the platform admin cannot approve');
select tests.expect_error($$select membership.review_application('e2000000-0000-4000-8000-0000000000a2', 'reject', 'no')$$,
  '42501', 'the platform admin cannot reject');
select tests.expect_count($$select tests.rows_updated('update membership.applications set status = ''approved'' where id = ''e2000000-0000-4000-8000-0000000000a2''')$$,
  0, 'the platform admin cannot change an application directly');
select tests.expect_count($$select tests.rows_updated('delete from membership.applications where id = ''e2000000-0000-4000-8000-0000000000a2''')$$,
  0, 'nor delete one');
reset role;
select tests.expect_count($$select count(*) from membership.applications
  where id in ('e2000000-0000-4000-8000-0000000000a2', 'e2000000-0000-4000-8000-0000000000b2') and status = 'submitted' and notes is null$$,
  2, 'the refused calls changed nothing');

\echo '== 5. Joining with an email that is already a member'
create temp table before_dup as select (select count(*) from membership.members) as members, (select count(*) from membership.outbox) as outbox;
grant select on before_dup to anon;
select set_config('request.jwt.claim.sub', '', false) \g /dev/null
set role anon;
select tests.expect_ok(format($$insert into membership.applications (org_id, applicant_name, applicant_email, level_id, consent_at, privacy_notice_version)
  values ('a0000000-0000-4000-8000-000000000001', 'Someone Else', %L, 'c0000000-0000-4000-8000-000000000011', now(), '2026-12-v1')$$,
  upper((select existing_email from totals))), 'anon joins an auto level with an existing member''s email: saved like any other');
select tests.expect_ok(format($$insert into membership.applications (org_id, applicant_name, applicant_email, level_id, consent_at, privacy_notice_version)
  values ('a0000000-0000-4000-8000-000000000001', 'Someone Else', %L, 'c0000000-0000-4000-8000-000000000013', now(), '2026-12-v1')$$,
  (select existing_email from totals)), 'and a review level: saved like any other');
select tests.expect_error($$select count(*) from membership.applications$$, '42501', 'anon still reads nothing back');
reset role;
select tests.expect_count($$select (select count(*) from membership.members) - b.members from before_dup b$$,
  0, 'no second member was created');
select tests.expect_count($$select (select count(*) from membership.outbox) - b.outbox from before_dup b$$,
  0, 'no email was queued (nothing tells the visitor or the member)');
select tests.expect_count(format($$select count(*) from membership.applications where lower(applicant_email) = %L
  and status = 'submitted' and member_id is null$$, (select existing_email from totals)),
  2, 'both wait in the queue for an officer');
select tests.expect_count(format($$select count(*) from membership.applications where lower(applicant_email) = %L
  and auto_approve_error = 'A member with this email address already exists in this organization.'$$, (select existing_email from totals)),
  1, 'the auto-level one tells officers (only) why it was not approved');

rollback;
