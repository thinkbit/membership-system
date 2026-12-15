-- Checks for MEM-07-3 (renewals & reminders: Test), RLS and access around the renewal job
-- (migrations 20261210121535_renewals_core.sql and 20261215031721_renewals_grace_lapse.sql):
--   * a member cannot change their own status or expiry date: not by a direct update, not through
--     change_member_status(), not as a grace or lapsed member trying to make themselves active,
--     and not by running the job; they can still edit their own name (the guard is specific)
--   * a treasurer can change status and expiry date of members of their own org only; another
--     org's officers cannot touch them either
--   * reminder outbox rows of Org A are not visible to Org B's owner or admin, to members of either
--     org (not even their own reminder), to Org A's treasurer, or to anon; Org A's owner sees them.
--     The same for renewal_reminders (where Org A's treasurer reads its own org). Nobody but the
--     job writes renewal_reminders or renewal_runs, and Org B cannot change or delete Org A's emails
--   * membership.grace_ends_on() gives the same last grace day as graceEndsOn() at month ends, the
--     year end, in leap years and with 0 grace days (src/lib/domain/grace-lapse-dates.test.ts)
-- Run with: bash supabase/tests/run.sh renewals_security (local throwaway Postgres only).
-- Runs in one transaction and rolls back.
--
-- Seed (fake data): Org A = sample-alumni (a..01): owner b..01, treasurer b..02, member Ana b..05.
-- Org B = sample-cycling (a..02): owner b..03, admin b..04, member Ben b..06.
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

-- Rows changed by an UPDATE / DELETE (0 when RLS hides the row).
create function tests.expect_rows(stmt text, expected bigint, label text) returns text
language plpgsql as $$
declare
  n bigint;
begin
  execute stmt;
  get diagnostics n = row_count;
  if n is distinct from expected then
    raise exception 'FAIL: % -> % rows changed, expected %', label, n, expected;
  end if;
  return 'PASS: ' || label || ' (' || n || ' rows)';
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

\set org_a a0000000-0000-4000-8000-000000000001
\set org_b a0000000-0000-4000-8000-000000000002
\set owner_a b0000000-0000-4000-8000-000000000001
\set treasurer_a b0000000-0000-4000-8000-000000000002
\set owner_b b0000000-0000-4000-8000-000000000003
\set admin_b b0000000-0000-4000-8000-000000000004
\set ana_user b0000000-0000-4000-8000-000000000005
\set ben_user b0000000-0000-4000-8000-000000000006
\set run_on 2045-06-01

-- ---------------------------------------------------------------------------------------------
-- Fixtures (as the superuser): Ana (Org A) and Ben (Org B) are active and due, so the job queues
-- a reminder for each. A second Org A member, Rico, is due as well (no account).
-- ---------------------------------------------------------------------------------------------
select id as ana from membership.members where org_id = :'org_a' and profile_id = :'ana_user' \gset
select id as ben from membership.members where org_id = :'org_b' and profile_id = :'ben_user' \gset

update membership.members set status = 'active', level_id = 'c0000000-0000-4000-8000-000000000011',
  joined_on = date '2044-06-01', expires_on = :'run_on'::date + 30 where id = :'ana';
update membership.members set status = 'active', level_id = 'c0000000-0000-4000-8000-000000000022',
  joined_on = date '2044-06-08', expires_on = :'run_on'::date + 7 where id = :'ben';
insert into membership.members (id, org_id, email, full_name, member_no, level_id, status, joined_on, expires_on)
values ('f0000000-0000-4000-8000-000000000301', :'org_a', 'rico.security@example.com', 'Rico Testcase', 'SEC-00001',
        'c0000000-0000-4000-8000-000000000012', 'active', date '2044-06-01', :'run_on'::date);
\set rico f0000000-0000-4000-8000-000000000301

select membership.process_org_renewals(:'org_a', :'run_on', 'schedule', null) \g /dev/null
select membership.process_org_renewals(:'org_b', :'run_on', 'schedule', null) \g /dev/null

create temp table reminder_mail as
select o.id, o.org_id, o.to_email from membership.outbox o where o.template = 'renewal.reminder';
grant select on reminder_mail to anon, authenticated;

\echo '== 0. The job queued reminder emails in both orgs'
select tests.expect_count(format($$select count(*) from reminder_mail where org_id = %L$$, :'org_a'), 2,
  'Org A: reminders for Ana (30 days) and Rico (expiry day)');
select tests.expect_count(format($$select count(*) from reminder_mail where org_id = %L$$, :'org_b'), 1,
  'Org B: a reminder for Ben (7 days)');
select tests.expect_count(format($$select count(*) from membership.renewal_reminders where org_id = %L$$, :'org_a'), 2,
  'Org A: two renewal_reminders rows');

-- =============================================================================================
\echo '== 1. A member cannot change their own status or expiry date'
-- =============================================================================================
set local role authenticated;
select set_config('request.jwt.claim.sub', :'ana_user', true) \g /dev/null

select tests.expect_count(format($$select count(*) from membership.members where id = %L$$, :'ana'), 1,
  'Ana can read her own member row');
select tests.expect_error(format($$update membership.members set status = 'grace' where id = %L$$, :'ana'), '42501',
  'Ana cannot change her own status (a valid lifecycle step, refused for her)');
select tests.expect_error(format($$update membership.members set expires_on = date '2099-12-31' where id = %L$$, :'ana'),
  '42501', 'Ana cannot extend her own expiry date');
select tests.expect_error(format($$update membership.members set expires_on = null where id = %L$$, :'ana'), '42501',
  'Ana cannot clear her own expiry date (never expire)');
select tests.expect_error(format($$update membership.members set joined_on = date '2000-01-01' where id = %L$$, :'ana'),
  '42501', 'Ana cannot change her own joined date');
select tests.expect_error(format($$update membership.members set level_id = 'c0000000-0000-4000-8000-000000000014' where id = %L$$, :'ana'),
  '42501', 'Ana cannot move herself to the lifetime level (which never expires)');
select tests.expect_error(format($$select membership.change_member_status(%L, 'suspended', 'self')$$, :'ana'), '42501',
  'Ana cannot change her status through change_member_status()');
select tests.expect_rows(format($$update membership.members set full_name = 'Ana Sample' where id = %L$$, :'ana'), 1,
  'Ana can still edit her own name (the guard is about status and dates only)');
select tests.expect_rows(format($$update membership.members set status = 'lapsed' where id = %L$$, :'rico'), 0,
  'Ana cannot change another member''s status (row hidden)');
select tests.expect_error($$select membership.run_renewals(date '2046-01-01')$$, '42501',
  'Ana cannot run the all-org job (it would move members on a date she picks)');
select tests.expect_error(format($$select membership.run_org_renewals(%L)$$, :'org_a'), '42501',
  'Ana cannot run her org''s job');
select tests.expect_error(format($$select membership.process_org_renewals(%L, date '2046-01-01', 'manual', %L)$$, :'org_a', :'ana_user'),
  '42501', 'Ana cannot call the internal per-org job');
reset role;

-- A member in grace or lapsed cannot make themselves active again (only a confirmed payment can).
update membership.members set status = 'grace' where id = :'ana';
set local role authenticated;
select set_config('request.jwt.claim.sub', :'ana_user', true) \g /dev/null
select tests.expect_error(format($$update membership.members set status = 'active' where id = %L$$, :'ana'), '42501',
  'Ana in grace cannot make herself active');
select tests.expect_error(format($$update membership.members set status = 'active', expires_on = date '2099-12-31' where id = %L$$, :'ana'),
  '42501', 'Ana in grace cannot renew herself with a new expiry date');
reset role;
update membership.members set status = 'lapsed' where id = :'ana';
set local role authenticated;
select set_config('request.jwt.claim.sub', :'ana_user', true) \g /dev/null
select tests.expect_error(format($$select membership.change_member_status(%L, 'active', 'I paid, trust me')$$, :'ana'), '42501',
  'Ana when lapsed cannot reinstate herself');
reset role;
select tests.expect_text(format($$select status || ' ' || expires_on from membership.members where id = %L$$, :'ana'),
  'lapsed ' || (:'run_on'::date + 30)::text, 'Ana''s status and expiry date are unchanged');

-- Same for Ben in Org B, who has no officer role anywhere.
set local role authenticated;
select set_config('request.jwt.claim.sub', :'ben_user', true) \g /dev/null
select tests.expect_error(format($$update membership.members set expires_on = expires_on + 365 where id = %L$$, :'ben'), '42501',
  'Ben cannot extend his own expiry date');
reset role;

-- =============================================================================================
\echo '== 2. A treasurer changes status and expiry only in their own org'
-- =============================================================================================
set local role authenticated;
select set_config('request.jwt.claim.sub', :'treasurer_a', true) \g /dev/null
select tests.expect_rows(format($$select membership.change_member_status(%L, 'active', 'Paid at the reunion')$$, :'ana'), 1,
  'Org A treasurer reinstates Ana (lapsed -> active) in Org A');
select tests.expect_rows(format($$update membership.members set expires_on = date '2046-07-01' where id = %L$$, :'ana'), 1,
  'Org A treasurer sets Ana''s expiry date in Org A');
select tests.expect_rows(format($$update membership.members set status = 'grace' where id = %L$$, :'rico'), 1,
  'Org A treasurer moves Rico to grace in Org A');

select tests.expect_rows(format($$update membership.members set status = 'grace' where id = %L$$, :'ben'), 0,
  'Org A treasurer cannot change the status of an Org B member (row hidden)');
select tests.expect_rows(format($$update membership.members set expires_on = date '2099-12-31' where id = %L$$, :'ben'), 0,
  'Org A treasurer cannot change the expiry date of an Org B member');
select tests.expect_error(format($$select membership.change_member_status(%L, 'suspended', 'cross-org')$$, :'ben'), '42501',
  'Org A treasurer cannot change an Org B status through change_member_status()');
select tests.expect_rows(format($$update membership.members set status = 'grace' where org_id = %L$$, :'org_b'), 0,
  'Org A treasurer''s bulk update reaches no Org B row');
select tests.expect_error(format($$select membership.run_org_renewals(%L)$$, :'org_b'), '42501',
  'Org A treasurer cannot run Org B''s job');
select tests.expect_error(format($$update membership.members set level_id = 'c0000000-0000-4000-8000-000000000014' where id = %L$$, :'ana'),
  '42501', 'a treasurer cannot change the level (owners and admins only)');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub', :'owner_b', true) \g /dev/null
select tests.expect_rows(format($$update membership.members set expires_on = date '2099-12-31' where id = %L$$, :'ana'), 0,
  'Org B owner cannot change an Org A member''s expiry date');
select tests.expect_error(format($$select membership.change_member_status(%L, 'lapsed', 'cross-org')$$, :'rico'), '42501',
  'Org B owner cannot change an Org A member''s status');
reset role;

select tests.expect_text(format($$select status || ' ' || expires_on from membership.members where id = %L$$, :'ana'),
  'active 2046-07-01', 'Ana: only the Org A treasurer''s changes were applied');
select tests.expect_text(format($$select status || ' ' || expires_on from membership.members where id = %L$$, :'ben'),
  'active ' || (:'run_on'::date + 7)::text, 'Ben (Org B) is unchanged');
select tests.expect_count(format($$select count(*) from membership.member_status_history
  where member_id = %L and changed_by = %L and to_status = 'active' and reason = 'Paid at the reunion'$$, :'ana', :'treasurer_a'), 1,
  'the treasurer''s reinstatement is in the history with their id and reason');

-- =============================================================================================
\echo '== 3. Reminder outbox rows of Org A are hidden from Org B officers and from members'
-- =============================================================================================
set local role authenticated;
select set_config('request.jwt.claim.sub', :'owner_a', true) \g /dev/null
select tests.expect_count(format($$select count(*) from membership.outbox where template = 'renewal.reminder' and org_id = %L$$, :'org_a'), 2,
  'Org A owner sees Org A''s reminder emails');
select tests.expect_count(format($$select count(*) from membership.outbox where template = 'renewal.reminder' and org_id = %L$$, :'org_b'), 0,
  'Org A owner sees none of Org B''s');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub', :'owner_b', true) \g /dev/null
select tests.expect_count(format($$select count(*) from membership.outbox where org_id = %L$$, :'org_a'), 0,
  'Org B owner sees no Org A outbox row');
select tests.expect_count($$select count(*) from membership.outbox where id in (select id from reminder_mail where org_id = 'a0000000-0000-4000-8000-000000000001')$$, 0,
  'Org B owner cannot read Org A reminders even by id');
select tests.expect_count($$select count(*) from membership.outbox where to_email in ('alumni.member@example.com', 'rico.security@example.com')$$, 0,
  'Org B owner cannot find Org A reminders by recipient');
select tests.expect_count(format($$select count(*) from membership.outbox where template = 'renewal.reminder' and org_id = %L$$, :'org_b'), 1,
  'Org B owner sees Org B''s own reminder');
select tests.expect_rows(format($$update membership.outbox set status = 'failed' where org_id = %L$$, :'org_a'), 0,
  'Org B owner cannot change Org A reminders');
select tests.expect_rows(format($$delete from membership.outbox where org_id = %L$$, :'org_a'), 0,
  'Org B owner cannot delete Org A reminders');
select tests.expect_count(format($$select count(*) from membership.renewal_reminders where org_id = %L$$, :'org_a'), 0,
  'Org B owner sees no Org A renewal_reminders row');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub', :'admin_b', true) \g /dev/null
select tests.expect_count(format($$select count(*) from membership.outbox where org_id = %L$$, :'org_a'), 0,
  'Org B admin sees no Org A outbox row');
select tests.expect_count(format($$select count(*) from membership.renewal_reminders where org_id = %L$$, :'org_a'), 0,
  'Org B admin sees no Org A renewal_reminders row');
select tests.expect_count(format($$select count(*) from membership.renewal_runs where org_id = %L$$, :'org_a'), 0,
  'Org B admin sees no Org A renewal_runs row');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub', :'ana_user', true) \g /dev/null
select tests.expect_count($$select count(*) from membership.outbox$$, 0,
  'Ana (member of Org A) sees no outbox row, not even her own reminder');
select tests.expect_count($$select count(*) from membership.renewal_reminders$$, 0,
  'Ana sees no renewal_reminders row');
select tests.expect_count($$select count(*) from membership.renewal_runs$$, 0, 'Ana sees no renewal_runs row');
select tests.expect_error(format($$insert into membership.renewal_reminders (org_id, member_id, expires_on, milestone, days_left, sent_on)
  values (%L, %L, date '2046-07-01', 0, 0, date '2046-07-01')$$, :'org_a', :'ana'), '42501',
  'Ana cannot insert a renewal_reminders row (to stop her reminders)');
select tests.expect_error(format($$insert into membership.outbox (org_id, to_email, template, payload)
  values (%L, 'someone@example.com', 'renewal.reminder', '{}')$$, :'org_a'), '42501',
  'Ana cannot queue a fake reminder email');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub', :'ben_user', true) \g /dev/null
select tests.expect_count($$select count(*) from membership.outbox$$, 0, 'Ben (member of Org B) sees no outbox row');
select tests.expect_count($$select count(*) from membership.renewal_reminders$$, 0, 'Ben sees no renewal_reminders row');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub', :'treasurer_a', true) \g /dev/null
select tests.expect_count(format($$select count(*) from membership.outbox where org_id = %L$$, :'org_b'), 0,
  'Org A treasurer sees no Org B outbox row');
select tests.expect_count(format($$select count(*) from membership.renewal_reminders where org_id = %L$$, :'org_a'), 2,
  'Org A treasurer reads Org A''s renewal_reminders (Renewals screen)');
select tests.expect_count(format($$select count(*) from membership.renewal_reminders where org_id = %L$$, :'org_b'), 0,
  'Org A treasurer reads no Org B renewal_reminders');
select tests.expect_error(format($$update membership.renewal_reminders set milestone = 30 where org_id = %L$$, :'org_a'), '42501',
  'Org A treasurer cannot change renewal_reminders (only the job writes them)');
select tests.expect_error(format($$delete from membership.renewal_runs where org_id = %L$$, :'org_a'), '42501',
  'Org A treasurer cannot delete renewal_runs');
reset role;

set local role anon;
select set_config('request.jwt.claim.sub', '', true) \g /dev/null
select tests.expect_error($$select count(*) from membership.outbox$$, '42501', 'anon cannot read the outbox');
select tests.expect_error($$select count(*) from membership.renewal_reminders$$, '42501', 'anon cannot read renewal_reminders');
select tests.expect_error($$select membership.run_renewals()$$, '42501', 'anon cannot run the job');
reset role;

-- =============================================================================================
\echo '== 4. grace_ends_on() matches graceEndsOn() at month ends, the year end, leap years, 0 days'
-- =============================================================================================
select tests.expect_text($$select string_agg(membership.grace_ends_on(e, d)::text, ',' order by n)
  from (values (1, date '2026-01-31', 30), (2, date '2026-01-31', 28), (3, date '2026-04-30', 31),
               (4, date '2026-12-31', 30), (5, date '2026-12-15', 16), (6, date '2026-12-31', 365),
               (7, date '2028-02-28', 1), (8, date '2028-01-31', 29), (9, date '2027-02-28', 1),
               (10, date '2100-02-28', 1), (11, date '2028-02-29', 365), (12, date '2026-12-31', 0),
               (13, date '2028-02-29', 0), (14, date '2026-12-31', -5)) v (n, e, d)$$,
  '2026-03-02,2026-02-28,2026-05-31,2027-01-30,2026-12-31,2027-12-31,2028-02-29,2028-02-29,2027-03-01,2100-03-01,2029-02-28,2026-12-31,2028-02-29,2026-12-31',
  'same last grace days as src/lib/domain/grace-lapse-dates.test.ts');

rollback;
