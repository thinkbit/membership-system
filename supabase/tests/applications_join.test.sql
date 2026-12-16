-- Checks for MEM-04-1 (join & applications: Core): who may submit an application from the public
-- join page, and how the privacy consent is recorded (migration 20261209094153).
--   * a signed-out visitor can submit an application for an active level with consent; the
--     consent time is set by the database (a back-dated value is replaced with now())
--   * without consent, for an archived level, for another org's level, or with review fields
--     filled in, the insert is refused and nothing is saved
--   * the visitor cannot read applications back
--   * nobody (not even the org owner or the superuser) can change a recorded consent afterwards
-- Run with: bash supabase/tests/run.sh applications_join (local throwaway Postgres only).
-- Runs in one transaction and rolls back.
--
-- Org A = sample-alumni (a..01, review level c..13; c..11 auto-approves since MEM-04-2), Org B = sample-cycling (a..02, level c..21).
-- Seed actors: Org A owner b..01.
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

grant execute on all functions in schema tests to anon, authenticated;

-- Fixture (as the superuser): archive one Org A level.
update membership.membership_levels set active = false where id = 'c0000000-0000-4000-8000-000000000012';
create temp table apps_before as select id from membership.applications;
grant select on apps_before to anon, authenticated;

\echo '== 1. Signed-out visitor submits an application'
select set_config('request.jwt.claim.sub', '', false) \g /dev/null
set role anon;
select tests.expect_ok($$insert into membership.applications
  (org_id, applicant_name, applicant_email, level_id, consent_at, privacy_notice_version)
  values ('a0000000-0000-4000-8000-000000000001', 'Juana Dela Prueba', 'juana.prueba@example.com',
          'c0000000-0000-4000-8000-000000000013', '2001-01-01T00:00:00Z', '2026-12-v1')$$,
  'anon can apply for an active level with consent');
select tests.expect_error($$insert into membership.applications
  (org_id, applicant_name, applicant_email, level_id)
  values ('a0000000-0000-4000-8000-000000000001', 'No Consent', 'no.consent@example.com',
          'c0000000-0000-4000-8000-000000000013')$$,
  '42501', 'anon cannot apply without consent');
select tests.expect_error($$insert into membership.applications
  (org_id, applicant_name, applicant_email, level_id, consent_at)
  values ('a0000000-0000-4000-8000-000000000001', 'Half Consent', 'half.consent@example.com',
          'c0000000-0000-4000-8000-000000000013', now())$$,
  '42501', 'anon cannot apply with a consent time but no notice version');
select tests.expect_error($$insert into membership.applications
  (org_id, applicant_name, applicant_email, level_id, consent_at, privacy_notice_version)
  values ('a0000000-0000-4000-8000-000000000001', 'Archived Pick', 'archived.pick@example.com',
          'c0000000-0000-4000-8000-000000000012', now(), '2026-12-v1')$$,
  '42501', 'anon cannot apply for an archived level');
select tests.expect_error($$insert into membership.applications
  (org_id, applicant_name, applicant_email, level_id, consent_at, privacy_notice_version)
  values ('a0000000-0000-4000-8000-000000000001', 'Other Org', 'other.org@example.com',
          'c0000000-0000-4000-8000-000000000021', now(), '2026-12-v1')$$,
  '42501', 'anon cannot apply to Org A with an Org B level');
select tests.expect_error($$insert into membership.applications
  (org_id, applicant_name, applicant_email, level_id, consent_at, privacy_notice_version, status, decided_at)
  values ('a0000000-0000-4000-8000-000000000001', 'Self Approved', 'self.approved@example.com',
          'c0000000-0000-4000-8000-000000000013', now(), '2026-12-v1', 'approved', now())$$,
  '42501', 'anon cannot submit an approved application');
select tests.expect_error($$insert into membership.applications
  (org_id, applicant_name, applicant_email, level_id, consent_at, privacy_notice_version, notes)
  values ('a0000000-0000-4000-8000-000000000001', 'Noted', 'noted@example.com',
          'c0000000-0000-4000-8000-000000000013', now(), '2026-12-v1', 'please approve')$$,
  '42501', 'anon cannot set reviewer notes');
select tests.expect_error($$insert into membership.applications
  (org_id, applicant_name, applicant_email, level_id, consent_at, privacy_notice_version)
  values ('a0000000-0000-4000-8000-000000000001', 'Bad Email', 'not-an-email',
          'c0000000-0000-4000-8000-000000000013', now(), '2026-12-v1')$$,
  '23514', 'the DB refuses a malformed email');
select tests.expect_error($$select count(*) from membership.applications$$, '42501', 'anon cannot read applications');
reset role;

select tests.expect_error($$insert into membership.applications
  (org_id, applicant_name, applicant_email, level_id, consent_at)
  values ('a0000000-0000-4000-8000-000000000001', 'Half Consent', 'half.consent@example.com',
          'c0000000-0000-4000-8000-000000000013', now())$$,
  '23514', 'the DB refuses a consent time without a notice version, even from the superuser');

\echo '== 2. What was saved'
select tests.expect_count($$select count(*) from membership.applications where id not in (select id from apps_before)$$,
  1, 'exactly one new application was saved');
select tests.expect_count($$select count(*) from membership.applications
  where id not in (select id from apps_before)
    and status = 'submitted' and consent_at = now() and privacy_notice_version = '2026-12-v1'
    and org_id = 'a0000000-0000-4000-8000-000000000001'$$,
  1, 'it is submitted, and its consent time is the database time, not the back-dated one');

\echo '== 3. The consent record cannot change'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from membership.applications where applicant_email = 'juana.prueba@example.com'$$,
  1, 'the Org A owner sees the new application');
select tests.expect_error($$update membership.applications set consent_at = now() - interval '1 day'
  where applicant_email = 'juana.prueba@example.com'$$, '42501', 'the owner cannot change the consent time');
select tests.expect_error($$update membership.applications set privacy_notice_version = 'other'
  where applicant_email = 'juana.prueba@example.com'$$, '42501', 'the owner cannot change the notice version');
select tests.expect_ok($$update membership.applications set notes = 'Looks good'
  where applicant_email = 'juana.prueba@example.com'$$, 'the owner can still update other fields');
reset role;
select tests.expect_error($$update membership.applications set consent_at = null, privacy_notice_version = null
  where applicant_email = 'juana.prueba@example.com'$$, '42501', 'even the superuser cannot erase the consent record');

rollback;
