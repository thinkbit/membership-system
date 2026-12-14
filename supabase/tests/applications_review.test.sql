-- Checks for MEM-04-2 (join & applications: Complete): the review queue decisions and auto-approve
-- levels (migration 20261209121939).
--   * only owners/admins of the application's org can approve or reject; treasurers, members,
--     other orgs' officers and anon cannot, and cannot call the internal functions
--   * approving creates the member (pending_payment, next member number of THAT org), an open
--     first invoice for the level's dues, one queued outbox email and an audit row
--   * rejecting needs a note, saves it, creates no member, queues one email
--   * Org A member numbers continue from Org A's counter whatever happens in Org B
--   * a new application for an auto-approve level is approved at once (anon or signed-in
--     visitor); if that fails it stays submitted in the queue with the reason recorded
--   * abuse protection: 3 public applications per email per org per 24 h, 30 per org per 10 min
--   * next_number() keeps its grants and checks after being re-created
-- Run with: bash supabase/tests/run.sh applications_review (local throwaway Postgres only).
-- Runs in one transaction and rolls back.
--
-- Org A = sample-alumni (a..01, "Sample Alumni Association", calendar year): review level
-- Associate c..13 (₱300/year), auto level Regular c..11 (₱500/year).
-- Org B = sample-cycling (a..02, "Sample Cycling Club"): review level Junior c..23 (free).
-- Seed actors: Org A owner b..01, treasurer b..02, member b..05; Org B owner b..03, admin b..04.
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

create function tests.expect_text(stmt text, expected text, label text) returns text
language plpgsql as $$
declare
  v text;
begin
  execute stmt into v;
  if v is distinct from expected then
    raise exception 'FAIL: % -> got %, expected %', label, v, expected;
  end if;
  return 'PASS: ' || label || ' (' || v || ')';
end;
$$;

grant execute on all functions in schema tests to anon, authenticated;

-- Fixture (as the superuser): submitted applications on review levels (no auto-approve).
insert into membership.applications (id, org_id, applicant_name, applicant_email, level_id, answers, consent_at, privacy_notice_version)
values
  ('e0000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-000000000001', 'Applicant One', 'applicant.one@example.com',
   'c0000000-0000-4000-8000-000000000013', '{"d0000000-0000-4000-8000-000000000011": "BS Math"}', now(), '2026-12-v1'),
  ('e0000000-0000-4000-8000-0000000000a2', 'a0000000-0000-4000-8000-000000000001', 'Applicant Two', 'applicant.two@example.com',
   'c0000000-0000-4000-8000-000000000013', '{}', now(), '2026-12-v1'),
  ('e0000000-0000-4000-8000-0000000000a3', 'a0000000-0000-4000-8000-000000000001', 'Applicant Three', 'applicant.three@example.com',
   'c0000000-0000-4000-8000-000000000013', '{}', now(), '2026-12-v1'),
  ('e0000000-0000-4000-8000-0000000000b1', 'a0000000-0000-4000-8000-000000000002', 'Rider One', 'rider.one@example.com',
   'c0000000-0000-4000-8000-000000000023', '{}', now(), '2026-12-v1');

select value as a_before from membership.org_counters
  where org_id = 'a0000000-0000-4000-8000-000000000001' and name = 'member_no' \gset
select value as b_before from membership.org_counters
  where org_id = 'a0000000-0000-4000-8000-000000000002' and name = 'member_no' \gset
select value as inv_a_before from membership.org_counters
  where org_id = 'a0000000-0000-4000-8000-000000000001' and name = 'invoice_no' \gset
create temp table counters as select :a_before::bigint as a_before, :b_before::bigint as b_before, :inv_a_before::bigint as inv_a_before;
create temp table outbox_before as select id from membership.outbox;
grant select on counters, outbox_before to anon, authenticated;

select tests.expect_count($$select count(*) from membership.applications where status = 'submitted'
  and id::text like 'e0000000%'$$, 4, 'the review-level fixtures stay submitted (no auto-approve)');

\echo '== 1. Who may decide'
select set_config('request.jwt.claim.sub', '', false) \g /dev/null
set role anon;
select tests.expect_error($$select membership.review_application('e0000000-0000-4000-8000-0000000000a1', 'approve')$$,
  '42501', 'anon cannot review');
reset role;

set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
select tests.expect_count($$select count(*) from membership.applications$$, 0, 'the treasurer cannot see the queue');
select tests.expect_error($$select membership.review_application('e0000000-0000-4000-8000-0000000000a1', 'approve')$$,
  '42501', 'the treasurer cannot approve');
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000005', false) \g /dev/null
select tests.expect_count($$select count(*) from membership.applications$$, 0, 'a member cannot see the queue');
select tests.expect_error($$select membership.review_application('e0000000-0000-4000-8000-0000000000a1', 'reject', 'no')$$,
  '42501', 'a member cannot reject');
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000004', false) \g /dev/null
select tests.expect_error($$select membership.review_application('e0000000-0000-4000-8000-0000000000a1', 'approve')$$,
  '42501', 'an Org B admin cannot approve an Org A application');
select tests.expect_error($$select membership.decide_application('e0000000-0000-4000-8000-0000000000a1', 'approve', null, null, 'x')$$,
  '42501', 'clients cannot call decide_application');
select tests.expect_error($$select membership.allocate_number('a0000000-0000-4000-8000-000000000001', 'member_no')$$,
  '42501', 'clients cannot call allocate_number');
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
select tests.expect_ok($$select membership.next_number('a0000000-0000-4000-8000-000000000001', 'receipt_no')$$,
  'next_number still works for an officer');
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000005', false) \g /dev/null
select tests.expect_error($$select membership.next_number('a0000000-0000-4000-8000-000000000001', 'receipt_no')$$,
  '42501', 'next_number still refuses a member');
reset role;
select tests.expect_count($$select count(*) from membership.applications where status <> 'submitted' and id::text like 'e0000000%'$$,
  0, 'nothing was decided by the refused calls');

\echo '== 2. Owner approves an Org A application'
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
select tests.expect_count($$select count(*) from membership.applications where status = 'submitted' and id::text like 'e0000000-%-0000000000a%'$$,
  3, 'the Org A owner sees the submitted applications');
select tests.expect_text($$select (membership.review_application('e0000000-0000-4000-8000-0000000000a1', 'approve', 'Welcome!')) ->> 'status'$$,
  'approved', 'the owner approves');
select tests.expect_error($$select membership.review_application('e0000000-0000-4000-8000-0000000000a1', 'approve')$$,
  'AP001', 'an application cannot be decided twice');
reset role;

select tests.expect_text($$select m.member_no from membership.members m where m.email = 'applicant.one@example.com'$$,
  'SAA-' || lpad((:a_before + 1)::text, 5, '0'), 'the member gets Org A''s next member number');
select tests.expect_count($$select count(*) from membership.members m
  where m.email = 'applicant.one@example.com' and m.status = 'pending_payment' and m.org_id = 'a0000000-0000-4000-8000-000000000001'
    and m.level_id = 'c0000000-0000-4000-8000-000000000013' and m.full_name = 'Applicant One'
    and m.custom = '{"d0000000-0000-4000-8000-000000000011": "BS Math"}' and m.consent_at is not null$$,
  1, 'the member is pending_payment on the level, with the answers and consent');
select tests.expect_count($$select count(*) from membership.member_status_history h
  join membership.members m on m.id = h.member_id
  where m.email = 'applicant.one@example.com' and h.from_status = 'applied' and h.to_status = 'pending_payment'
    and h.reason = 'Application approved' and h.changed_by = 'b0000000-0000-4000-8000-000000000001'$$,
  1, 'the history records applied -> pending_payment by the owner');
select tests.expect_count($$select count(*) from membership.invoices i
  join membership.members m on m.org_id = i.org_id and m.id = i.member_id
  where m.email = 'applicant.one@example.com' and i.status = 'open'
    and i.amount_centavos = membership.first_year_dues_centavos(30000, 'year', 'calendar', (now() at time zone 'Asia/Manila')::date)
    and i.period_start = (now() at time zone 'Asia/Manila')::date
    and i.period_end = make_date(extract(year from (now() at time zone 'Asia/Manila'))::int, 12, 31)
    and i.due_on = (now() at time zone 'Asia/Manila')::date + 14
    and i.invoice_no = 'INV-' || lpad(((select inv_a_before from counters) + 1)::text, 5, '0')$$,
  1, 'one open first invoice for the level dues (calendar year: pro-rated, MEM-03-5; ends 31 December)');
select tests.expect_count($$select count(*) from membership.applications a
  join membership.members m on m.id = a.member_id
  where a.id = 'e0000000-0000-4000-8000-0000000000a1' and a.status = 'approved' and a.notes = 'Welcome!'
    and a.reviewer_id = 'b0000000-0000-4000-8000-000000000001' and a.decided_at is not null$$,
  1, 'the application is approved, linked to the member, with reviewer and note');
select tests.expect_count($$select count(*) from membership.outbox o where o.id not in (select id from outbox_before)
  and o.to_email = 'applicant.one@example.com'$$, 1, 'exactly one email to the applicant');
select tests.expect_count($$select count(*) from membership.outbox o where o.to_email = 'applicant.one@example.com'
  and o.template = 'application.approved' and o.status = 'queued'
  and o.payload ->> 'member_no' = 'SAA-' || lpad(((select a_before from counters) + 1)::text, 5, '0')
  and (o.payload ->> 'amount_centavos')::int = membership.first_year_dues_centavos(30000, 'year', 'calendar', (now() at time zone 'Asia/Manila')::date)$$, 1, 'it is a queued approval email with the member and invoice numbers');
select tests.expect_count($$select count(*) from membership.audit_log l
  where l.target_id = 'e0000000-0000-4000-8000-0000000000a1' and l.action = 'application.approve'
    and l.actor_id = 'b0000000-0000-4000-8000-000000000001'$$, 1, 'one audit row with the owner as actor');

\echo '== 3. Rejecting'
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
select tests.expect_error($$select membership.review_application('e0000000-0000-4000-8000-0000000000a2', 'reject', '   ')$$,
  'AP002', 'rejecting needs a note');
select tests.expect_error($$select membership.review_application('e0000000-0000-4000-8000-0000000000a2', 'reject', repeat('x', 1001))$$,
  'AP003', 'the note is at most 1000 characters');
select tests.expect_error($$select membership.review_application('e0000000-0000-4000-8000-0000000000a2', 'maybe')$$,
  '22023', 'the decision must be approve or reject');
select tests.expect_text($$select (membership.review_application('e0000000-0000-4000-8000-0000000000a2', 'reject', ' Not a graduate of the school. ')) ->> 'status'$$,
  'rejected', 'the owner rejects with a note');
reset role;
select tests.expect_count($$select count(*) from membership.applications a where a.id = 'e0000000-0000-4000-8000-0000000000a2'
  and a.status = 'rejected' and a.notes = 'Not a graduate of the school.' and a.member_id is null and a.decided_at is not null$$,
  1, 'the note is saved (trimmed) and no member is linked');
select tests.expect_count($$select count(*) from membership.members where email = 'applicant.two@example.com'$$,
  0, 'no member is created');
select tests.expect_count($$select count(*) from membership.outbox o where o.to_email = 'applicant.two@example.com'
  and o.template = 'application.rejected' and o.status = 'queued' and o.payload ->> 'reason' = 'Not a graduate of the school.'$$,
  1, 'one queued rejection email with the reason');
select tests.expect_count($$select count(*) from membership.outbox o where o.id not in (select id from outbox_before)$$,
  2, 'two emails in total so far (one per decision)');

\echo '== 4. Member numbers are per org'
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000004', false) \g /dev/null
select tests.expect_ok($$select membership.review_application('e0000000-0000-4000-8000-0000000000b1', 'approve')$$,
  'the Org B admin approves an Org B application');
reset role;
select tests.expect_text($$select m.member_no from membership.members m where m.email = 'rider.one@example.com'$$,
  'SCC-' || lpad((:b_before + 1)::text, 5, '0'), 'Org B continues from Org B''s own counter');
select tests.expect_count($$select count(*) from membership.invoices i join membership.members m on m.id = i.member_id
  where m.email = 'rider.one@example.com' and i.status = 'open' and i.amount_centavos = 0
    and i.period_end = ((now() at time zone 'Asia/Manila')::date + interval '1 year' - interval '1 day')::date$$,
  1, 'a free level still gets its open first invoice (anniversary year)');
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
select tests.expect_ok($$select membership.review_application('e0000000-0000-4000-8000-0000000000a3', 'approve')$$,
  'the Org A owner approves another application');
reset role;
select tests.expect_text($$select m.member_no from membership.members m where m.email = 'applicant.three@example.com'$$,
  'SAA-' || lpad((:a_before + 2)::text, 5, '0'), 'Org A continues at +2, unaffected by the Org B approval');

\echo '== 5. Auto-approve levels skip the queue'
select set_config('request.jwt.claim.sub', '', false) \g /dev/null
set role anon;
select tests.expect_ok($$insert into membership.applications
  (org_id, applicant_name, applicant_email, level_id, consent_at, privacy_notice_version)
  values ('a0000000-0000-4000-8000-000000000001', 'Auto Applicant', 'auto.applicant@example.com',
          'c0000000-0000-4000-8000-000000000011', now(), '2026-12-v1')$$, 'anon applies for an auto-approve level');
reset role;
select tests.expect_count($$select count(*) from membership.applications a join membership.members m on m.id = a.member_id
  where a.applicant_email = 'auto.applicant@example.com' and a.status = 'approved' and a.reviewer_id is null
    and m.status = 'pending_payment' and m.member_no = 'SAA-' || lpad(((select a_before from counters) + 3)::text, 5, '0')$$,
  1, 'it is approved at once with the next member number');
select tests.expect_count($$select count(*) from membership.invoices i join membership.members m on m.id = i.member_id
  where m.email = 'auto.applicant@example.com' and i.status = 'open'
    and i.amount_centavos = membership.first_year_dues_centavos(50000, 'year', 'calendar', (now() at time zone 'Asia/Manila')::date)$$,
  1, 'and has an open first invoice');
select tests.expect_count($$select count(*) from membership.outbox where to_email = 'auto.applicant@example.com' and template = 'application.approved'$$,
  1, 'and one queued approval email');
select tests.expect_count($$select count(*) from membership.audit_log l join membership.applications a on a.id = l.target_id
  where a.applicant_email = 'auto.applicant@example.com' and l.action = 'application.auto_approve' and l.actor_id is null$$,
  1, 'logged as a system action');

set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000005', false) \g /dev/null
select tests.expect_ok($$insert into membership.applications
  (org_id, applicant_name, applicant_email, level_id, consent_at, privacy_notice_version)
  values ('a0000000-0000-4000-8000-000000000002', 'Signed In Visitor', 'signed.in.visitor@example.com',
          'c0000000-0000-4000-8000-000000000021', now(), '2026-12-v1')$$,
  'a signed-in non-officer applies for an Org B auto level');
reset role;
select tests.expect_count($$select count(*) from membership.applications where applicant_email = 'signed.in.visitor@example.com' and status = 'approved'$$,
  1, 'auto-approve works for signed-in visitors too (not only anon)');

\echo '== 6. If auto-approve fails, the application waits in the queue'
-- An email that is already a member of Org A (seed data).
select email as taken_email from membership.members
  where org_id = 'a0000000-0000-4000-8000-000000000001' and status = 'active' order by email limit 1 \gset
select set_config('request.jwt.claim.sub', '', false) \g /dev/null
set role anon;
select tests.expect_ok(format($$insert into membership.applications
  (org_id, applicant_name, applicant_email, level_id, consent_at, privacy_notice_version)
  values ('a0000000-0000-4000-8000-000000000001', 'Already Member', %L,
          'c0000000-0000-4000-8000-000000000011', now(), '2026-12-v1')$$, :'taken_email'),
  'an applicant whose email is already a member can still apply');
reset role;
select tests.expect_count(format($$select count(*) from membership.applications
  where applicant_name = 'Already Member' and applicant_email = %L and status = 'submitted' and member_id is null$$, :'taken_email'),
  1, 'the application is saved and stays submitted');
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
select tests.expect_error($$select membership.review_application(
  (select id from membership.applications where applicant_name = 'Already Member'), 'approve')$$,
  '23505', 'approving it reports the existing member');
reset role;

-- A full review level: approval is refused and nothing changes.
update membership.membership_levels set max_members = (
  select count(*) from membership.members m where m.level_id = 'c0000000-0000-4000-8000-000000000013'
    and membership.is_level_seat_status(m.status))
  where id = 'c0000000-0000-4000-8000-000000000013';
insert into membership.applications (id, org_id, applicant_name, applicant_email, level_id, consent_at, privacy_notice_version)
values ('e0000000-0000-4000-8000-0000000000a4', 'a0000000-0000-4000-8000-000000000001', 'Applicant Four',
        'applicant.four@example.com', 'c0000000-0000-4000-8000-000000000013', now(), '2026-12-v1');
select value as a_mid from membership.org_counters
  where org_id = 'a0000000-0000-4000-8000-000000000001' and name = 'member_no' \gset
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
select tests.expect_error($$select membership.review_application('e0000000-0000-4000-8000-0000000000a4', 'approve')$$,
  'ML001', 'approving on a full level is refused');
reset role;
select tests.expect_count($$select count(*) from membership.applications where id = 'e0000000-0000-4000-8000-0000000000a4' and status = 'submitted'$$,
  1, 'the application stays submitted');
select tests.expect_count($$select count(*) from membership.members where email = 'applicant.four@example.com'$$,
  0, 'no member is left behind');
select tests.expect_count(format($$select value from membership.org_counters
  where org_id = 'a0000000-0000-4000-8000-000000000001' and name = 'member_no'$$), :a_mid,
  'no member number is used up');

\echo '== 7. The auto-approve failure reason is recorded for officers'
select tests.expect_count(format($$select count(*) from membership.applications
  where applicant_name = 'Already Member' and auto_approve_error = 'A member with this email address already exists in this organization.'$$),
  1, 'the queue shows why auto-approve failed');
select set_config('request.jwt.claim.sub', '', false) \g /dev/null
set role anon;
select tests.expect_ok($$insert into membership.applications
  (org_id, applicant_name, applicant_email, level_id, consent_at, privacy_notice_version, auto_approve_error)
  values ('a0000000-0000-4000-8000-000000000001', 'Fake Reason', 'fake.reason@example.com',
          'c0000000-0000-4000-8000-000000000013', now(), '2026-12-v1', 'Approve me, I am special')$$,
  'anon tries to set a failure reason');
reset role;
select tests.expect_count($$select count(*) from membership.applications
  where applicant_email = 'fake.reason@example.com' and auto_approve_error is null$$,
  1, 'only the database writes the failure reason');

\echo '== 8. Abuse protection for public submissions'
select set_config('request.jwt.claim.sub', '', false) \g /dev/null
set role anon;
select tests.expect_ok($$insert into membership.applications
  (org_id, applicant_name, applicant_email, level_id, consent_at, privacy_notice_version)
  select 'a0000000-0000-4000-8000-000000000001', 'Repeat Applicant', 'Repeat.Applicant@example.com',
         'c0000000-0000-4000-8000-000000000013', now(), '2026-12-v1'$$, 'a first application from an email');
select tests.expect_ok($$insert into membership.applications
  (org_id, applicant_name, applicant_email, level_id, consent_at, privacy_notice_version)
  values ('a0000000-0000-4000-8000-000000000001', 'Repeat Applicant', 'repeat.applicant@example.com',
          'c0000000-0000-4000-8000-000000000013', now(), '2026-12-v1'),
         ('a0000000-0000-4000-8000-000000000001', 'Repeat Applicant', 'REPEAT.applicant@example.com',
          'c0000000-0000-4000-8000-000000000013', now(), '2026-12-v1')$$, 'a second and third (any letter case)');
select tests.expect_error($$insert into membership.applications
  (org_id, applicant_name, applicant_email, level_id, consent_at, privacy_notice_version)
  values ('a0000000-0000-4000-8000-000000000001', 'Repeat Applicant', 'repeat.applicant@example.com',
          'c0000000-0000-4000-8000-000000000013', now(), '2026-12-v1')$$,
  'AP004', 'a fourth from the same email in 24 hours is refused');
select tests.expect_ok($$insert into membership.applications
  (org_id, applicant_name, applicant_email, level_id, consent_at, privacy_notice_version)
  values ('a0000000-0000-4000-8000-000000000002', 'Repeat Applicant', 'repeat.applicant@example.com',
          'c0000000-0000-4000-8000-000000000023', now(), '2026-12-v1')$$,
  'the same email can still apply to another org');
-- Fill Org B's 10-minute window up to 30 with distinct emails, then one more.
reset role;
select count(*) as b_recent from membership.applications
  where org_id = 'a0000000-0000-4000-8000-000000000002' and created_at > now() - interval '10 minutes' \gset
create temp table b_fill as select generate_series(1, 30 - :b_recent) as n;
grant select on b_fill to anon;
set role anon;
select tests.expect_ok($$insert into membership.applications
  (org_id, applicant_name, applicant_email, level_id, consent_at, privacy_notice_version)
  select 'a0000000-0000-4000-8000-000000000002', 'Flood ' || n, 'flood.' || n || '@example.com',
         'c0000000-0000-4000-8000-000000000023', now(), '2026-12-v1' from b_fill$$,
  'Org B takes up to 30 applications in 10 minutes');
select tests.expect_error($$insert into membership.applications
  (org_id, applicant_name, applicant_email, level_id, consent_at, privacy_notice_version)
  values ('a0000000-0000-4000-8000-000000000002', 'Flood Extra', 'flood.extra@example.com',
          'c0000000-0000-4000-8000-000000000023', now(), '2026-12-v1')$$,
  'AP005', 'the 31st in 10 minutes is refused');
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000003', false) \g /dev/null
select tests.expect_ok($$insert into membership.applications
  (org_id, applicant_name, applicant_email, level_id, consent_at, privacy_notice_version)
  values ('a0000000-0000-4000-8000-000000000002', 'Added By Owner', 'added.by.owner@example.com',
          'c0000000-0000-4000-8000-000000000023', now(), '2026-12-v1')$$,
  'the org owner is not limited');
reset role;

\echo '== 9. next_number() keeps its grants and checks'
select set_config('request.jwt.claim.sub', '', false) \g /dev/null
set role anon;
select tests.expect_error($$select membership.next_number('a0000000-0000-4000-8000-000000000001', 'member_no')$$,
  '42501', 'anon still cannot call next_number');
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
select tests.expect_error($$select membership.next_number('a0000000-0000-4000-8000-000000000001', 'ticket_no')$$,
  '22023', 'an unknown counter is still refused');
select value as before_next from membership.org_counters
  where org_id = 'a0000000-0000-4000-8000-000000000001' and name = 'invoice_no' \gset
select tests.expect_count($$select membership.next_number('a0000000-0000-4000-8000-000000000001', 'invoice_no')$$,
  :before_next + 1, 'next_number still returns the next value of the same counter');
reset role;

rollback;
