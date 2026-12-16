-- Checks for MEM-05-2 (member records complete): membership.update_member_membership() (status
-- and dates; lifecycle rules, reason required, officers of the org only) and
-- membership.import_members() (owners/admins only, duplicates by email skipped, one bad row does
-- not stop the others, at most 1,000 rows), plus the status history they leave behind and that a
-- treasurer still cannot edit name, email, level or batch.
--
-- Run by supabase/tests/run.sh on a LOCAL throwaway Postgres 16 (README "SQL tests").
-- Runs in one transaction and rolls back.
--
-- Seed actors: org1 (sample-alumni) a..01: owner b..01, treasurer b..02, member b..05
--              org2 (sample-cycling) a..02: owner b..03, admin b..04, member b..06
-- Seed levels: org1 c..11 (Regular), org2 c..21.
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

create function tests.expect_true(stmt text, label text) returns text
language plpgsql as $$
declare
  ok boolean;
begin
  execute stmt into ok;
  if ok is not true then
    raise exception 'FAIL: %', label;
  end if;
  return 'PASS: ' || label;
end;
$$;

grant execute on all functions in schema tests to anon, authenticated;

-- An active org1 member, and an org1 member's email written in another case.
select id as active_id from membership.members
where org_id = 'a0000000-0000-4000-8000-000000000001' and status = 'active'
order by member_no limit 1 \gset
select upper(email) as existing_email from membership.members
where org_id = 'a0000000-0000-4000-8000-000000000001' order by member_no limit 1 \gset
select count(*) as org1_before from membership.members
where org_id = 'a0000000-0000-4000-8000-000000000001' \gset

-- A fresh applicant without a member number (for the "gets a number" check).
insert into membership.members (id, org_id, email, full_name, level_id, status)
values ('e0000000-0000-4000-8000-0000000005a1', 'a0000000-0000-4000-8000-000000000001',
        'mem05.applicant@example.com', 'Applicant Sample', 'c0000000-0000-4000-8000-000000000011', 'applied');

\echo '== 1. Import: owner only, duplicates skipped, bad rows reported, valid rows saved'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
set role authenticated;
select jsonb_agg(r order by (r ->> 'row')::int)::text as import_result from jsonb_array_elements(
  membership.import_members('a0000000-0000-4000-8000-000000000001', format($j$[
    {"row": 2, "full_name": "Imported Sample One", "email": "mem05.import.one@example.com",
     "level_id": "c0000000-0000-4000-8000-000000000011", "batch": "2010", "status": "active",
     "joined_on": "2026-01-15", "expires_on": "2026-12-31"},
    {"row": 3, "full_name": "Existing Sample", "email": "%s",
     "level_id": "c0000000-0000-4000-8000-000000000011"},
    {"row": 4, "full_name": "Wrong Org Level", "email": "mem05.import.wrong@example.com",
     "level_id": "c0000000-0000-4000-8000-000000000021"},
    {"row": 5, "full_name": "Bad Dates", "email": "mem05.import.dates@example.com",
     "level_id": "c0000000-0000-4000-8000-000000000011", "joined_on": "2026-05-01", "expires_on": "2026-01-01"},
    {"row": 6, "full_name": "Imported Sample Two", "email": "mem05.import.two@example.com",
     "level_id": "c0000000-0000-4000-8000-000000000011", "status": "lapsed"},
    {"row": 7, "full_name": "Not Importable", "email": "mem05.import.applied@example.com",
     "level_id": "c0000000-0000-4000-8000-000000000011", "status": "applied"}
  ]$j$, :'existing_email')::jsonb)
) r \gset
reset role;

select tests.expect_true(format($$select (%L::jsonb -> 0 ->> 'result') = 'imported'
  and (%L::jsonb -> 0 ->> 'member_no') like 'SAA-%%'$$, :'import_result', :'import_result'),
  'valid row is imported with an SAA- member number');
select tests.expect_true(format($$select (%L::jsonb -> 1 ->> 'result') = 'duplicate'$$, :'import_result'),
  'existing email (other case) is a duplicate');
select tests.expect_true(format($$select (%L::jsonb -> 2 ->> 'result') = 'error'
  and (%L::jsonb -> 2 ->> 'message') like '%%level%%'$$, :'import_result', :'import_result'),
  'another org''s level is an error, not imported');
select tests.expect_true(format($$select (%L::jsonb -> 3 ->> 'message') = 'the expiry date is before the join date'$$, :'import_result'),
  'expiry before join date is reported in plain words');
select tests.expect_true(format($$select (%L::jsonb -> 4 ->> 'result') = 'imported'$$, :'import_result'),
  'rows after failing rows are still imported');
select tests.expect_true(format($$select (%L::jsonb -> 5 ->> 'result') = 'error'$$, :'import_result'),
  'status "applied" cannot be imported');
select tests.expect_true(format($$select count(*) = %s + 3 from membership.members
  where org_id = 'a0000000-0000-4000-8000-000000000001'$$, :'org1_before'),
  'exactly the 2 valid rows were added (plus the test applicant)');
select tests.expect_true($$select count(*) = 0 from membership.members
  where email in ('mem05.import.wrong@example.com', 'mem05.import.dates@example.com', 'mem05.import.applied@example.com')$$,
  'no invalid row was saved');
select tests.expect_true($$select h.reason = 'Imported from CSV' and h.changed_by = 'b0000000-0000-4000-8000-000000000001'
    and h.from_status is null and h.to_status = 'active'
  from membership.member_status_history h
  join membership.members m on m.org_id = h.org_id and m.id = h.member_id
  where m.email = 'mem05.import.one@example.com'$$,
  'imported member has a history row with reason and importer');
select tests.expect_true($$select batch = '2010' and joined_on = '2026-01-15' and expires_on = '2026-12-31'
  from membership.members where email = 'mem05.import.one@example.com'$$, 'batch and dates are saved');
select tests.expect_true($$select current_setting('membership.status_reason', true) = ''$$,
  'the import reason does not leak into later status changes');

select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
set role authenticated;
select tests.expect_error($$select membership.import_members('a0000000-0000-4000-8000-000000000001',
  (select jsonb_agg(jsonb_build_object('row', g, 'full_name', 'Too Many', 'email', 'mem05.many.' || g || '@example.com',
     'level_id', 'c0000000-0000-4000-8000-000000000011')) from generate_series(1, 1001) g))$$,
  '54000', 'more than 1,000 rows are refused');
select tests.expect_error($$select membership.import_members('a0000000-0000-4000-8000-000000000001', '{}'::jsonb)$$,
  '22023', 'rows must be an array');
reset role;

select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
set role authenticated;
select tests.expect_error($$select membership.import_members('a0000000-0000-4000-8000-000000000001',
  '[{"row": 2, "full_name": "T", "email": "mem05.treasurer@example.com", "level_id": "c0000000-0000-4000-8000-000000000011"}]')$$,
  '42501', 'treasurer cannot import');
reset role;

select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000003', false) \g /dev/null
set role authenticated;
select tests.expect_error($$select membership.import_members('a0000000-0000-4000-8000-000000000001',
  '[{"row": 2, "full_name": "T", "email": "mem05.other@example.com", "level_id": "c0000000-0000-4000-8000-000000000011"}]')$$,
  '42501', 'another org''s owner cannot import into org1');
reset role;

select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000005', false) \g /dev/null
set role authenticated;
select tests.expect_error($$select membership.import_members('a0000000-0000-4000-8000-000000000001', '[]')$$,
  '42501', 'a member cannot import');
reset role;

select set_config('request.jwt.claim.sub', '', false) \g /dev/null
set role anon;
select tests.expect_error($$select membership.import_members('a0000000-0000-4000-8000-000000000001', '[]')$$,
  '42501', 'anon cannot call import_members');
select tests.expect_error(format($$select membership.update_member_membership('a0000000-0000-4000-8000-000000000001',
  %L, 'suspended', 'x', null, null)$$, :'active_id'), '42501', 'anon cannot call update_member_membership');
reset role;

\echo '== 2. Status and dates: treasurer allowed, lifecycle enforced, reason required'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
set role authenticated;
select tests.expect_true(format($$select (membership.update_member_membership('a0000000-0000-4000-8000-000000000001',
  %L, 'suspended', 'Unpaid dues after two reminders', '2025-01-01', '2026-12-31') ->> 'status') = 'suspended'$$, :'active_id'),
  'treasurer suspends an active member with a reason');
reset role;
select tests.expect_true(format($$select status = 'suspended' and joined_on = '2025-01-01' and expires_on = '2026-12-31'
  from membership.members where id = %L$$, :'active_id'), 'status and dates are saved together');
select tests.expect_true(format($$select h.from_status = 'active' and h.to_status = 'suspended'
    and h.reason = 'Unpaid dues after two reminders' and h.changed_by = 'b0000000-0000-4000-8000-000000000002'
  from membership.member_status_history h where h.member_id = %L order by h.changed_at desc, h.created_at desc limit 1$$, :'active_id'),
  'history records old and new status, reason and the treasurer');

set role authenticated;
select tests.expect_error(format($$select membership.update_member_membership('a0000000-0000-4000-8000-000000000001',
  %L, 'grace', 'Wrong move', null, null)$$, :'active_id'), '23514', 'suspended -> grace is refused');
select tests.expect_error(format($$select membership.update_member_membership('a0000000-0000-4000-8000-000000000001',
  %L, 'active', '   ', null, null)$$, :'active_id'), '22023', 'a status change without a reason is refused');
select tests.expect_error(format($$select membership.update_member_membership('a0000000-0000-4000-8000-000000000001',
  %L, 'suspended', null, '2026-05-01', '2026-01-01')$$, :'active_id'), '23514', 'expiry before join date is refused');
select tests.expect_error(format($$select membership.update_member_membership('a0000000-0000-4000-8000-000000000001',
  %L, 'no_such_status', 'x', null, null)$$, :'active_id'), '22023', 'unknown status is refused');
select tests.expect_error(format($$select membership.update_member_membership('a0000000-0000-4000-8000-000000000001',
  %L, 'suspended', repeat('x', 501), null, null)$$, :'active_id'), '22001', 'a reason over 500 characters is refused');
select tests.expect_true(format($$select (membership.update_member_membership('a0000000-0000-4000-8000-000000000001',
  %L, 'suspended', null, '2025-01-01', '2027-06-30') ->> 'status') = 'suspended'$$, :'active_id'),
  'dates alone change without a reason');
-- Column guard (data foundation): a treasurer still cannot edit name, email, level or batch.
select tests.expect_error(format($$update membership.members set full_name = 'Renamed' where id = %L$$, :'active_id'),
  '42501', 'treasurer cannot change the name');
select tests.expect_error(format($$update membership.members set email = 'mem05.renamed@example.com' where id = %L$$, :'active_id'),
  '42501', 'treasurer cannot change the email');
select tests.expect_error(format($$update membership.members set batch = '1999' where id = %L$$, :'active_id'),
  '42501', 'treasurer cannot change the batch');
reset role;

-- Org1 member id under org2: refused for the org2 owner (not found in their org) and the org1 id.
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000003', false) \g /dev/null
set role authenticated;
select tests.expect_error(format($$select membership.update_member_membership('a0000000-0000-4000-8000-000000000002',
  %L, 'active', 'Cross-org attempt', null, null)$$, :'active_id'), 'P0002', 'org2 owner cannot reach an org1 member through org2');
select tests.expect_error(format($$select membership.update_member_membership('a0000000-0000-4000-8000-000000000001',
  %L, 'active', 'Cross-org attempt', null, null)$$, :'active_id'), '42501', 'org2 owner cannot change org1 members');
reset role;

select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000005', false) \g /dev/null
set role authenticated;
select tests.expect_error(format($$select membership.update_member_membership('a0000000-0000-4000-8000-000000000001',
  %L, 'active', 'Self service', null, null)$$, :'active_id'), '42501', 'a member cannot change statuses');
reset role;

\echo '== 3. Owner: a member without a number gets one when the status needs it'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
set role authenticated;
select tests.expect_true($$select (membership.update_member_membership('a0000000-0000-4000-8000-000000000001',
  'e0000000-0000-4000-8000-0000000005a1', 'pending_payment', 'Approved by the board', null, null) ->> 'member_no') is null$$,
  'applied -> pending_payment needs no member number');
select tests.expect_true($$select (membership.update_member_membership('a0000000-0000-4000-8000-000000000001',
  'e0000000-0000-4000-8000-0000000005a1', 'active', 'Paid in cash at the reunion', '2026-12-15', '2027-12-14') ->> 'member_no') like 'SAA-%'$$,
  'pending_payment -> active gives a member number');
select tests.expect_true($$select count(*) = 3 from membership.member_status_history
  where member_id = 'e0000000-0000-4000-8000-0000000005a1'$$, 'the owner sees the 3-step history (created, approved, active)');
reset role;

select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000003', false) \g /dev/null
set role authenticated;
select tests.expect_true($$select count(*) = 0 from membership.member_status_history
  where member_id = 'e0000000-0000-4000-8000-0000000005a1'$$, 'another org''s owner sees none of that history');
reset role;

rollback;
