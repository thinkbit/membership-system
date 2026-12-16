-- Checks for MEM-07-5 (renewals & reminders: Stretch, the renewals board), migration
-- 20261216064121_renewals_board.sql:
--   * renewal_board_segment(): due (active, renews, expires today .. today + 30), grace, lapsed
--     this Manila month; a member expiring today is due, one 31 days out or expired is not, a
--     lifetime level never is, a member who lapsed last month (also 23:59 Manila on the last day)
--     is not on the board while one who lapsed at 00:00 Manila on the 1st is (same cases as
--     src/lib/domain/renewals-board.test.ts)
--   * renewal_board_members(): the three lists of one org with level, expiry and open amount
--     (open invoices minus confirmed payments; paid, void and waived invoices not counted)
--   * the reminder subject and text (₱ with 2 decimals, dates as '31 Dec 2026')
--   * send_renewal_board_reminders(): one queued outbox row per member in the list, address from
--     the member row, one audit row; owners and admins only (treasurer, member, platform admin,
--     another org's admin and anon refused); unknown segment refused; internal function not callable
-- Run with: bash supabase/tests/run.sh renewals_board (local throwaway Postgres only).
-- Runs in one transaction and rolls back. Fake data only (@example.com).
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned

begin;

create schema tests;
grant usage on schema tests to anon, authenticated;

create function tests.expect_text(actual text, expected text, label text) returns text
language plpgsql as $$
begin
  if actual is distinct from expected then
    raise exception 'FAIL: % -> got %, expected %', label, actual, expected;
  end if;
  return 'PASS: ' || label;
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

create function tests.expect_error(stmt text, expected_state text, label text) returns text
language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    if sqlstate = expected_state then
      return 'PASS: ' || label || ' (' || sqlstate || ')';
    end if;
    raise exception 'FAIL: % -> got SQLSTATE %, expected %', label, sqlstate, expected_state;
  end;
  raise exception 'FAIL: % -> no error, expected %', label, expected_state;
end;
$$;

grant execute on all functions in schema tests to anon, authenticated;

\set org_a a0000000-0000-4000-8000-000000000001
\set owner_a b0000000-0000-4000-8000-000000000001
\set treasurer_a b0000000-0000-4000-8000-000000000002
\set admin_b b0000000-0000-4000-8000-000000000004
\set ana_user b0000000-0000-4000-8000-000000000005
\set org_t a0000000-0000-4000-8000-000000000075
\set platform_user b0000000-0000-4000-8000-0000000007c5

-- =============================================================================================
\echo '== 1. The list rules (same cases as renewals-board.test.ts), Manila day 2031-03-15'
-- =============================================================================================
select tests.expect_text(membership.renewal_board_segment('active', 'year', '2031-03-15', null, '2031-03-15'), 'due',
  'a member expiring today is due');
select tests.expect_text(membership.renewal_board_segment('active', 'month', '2031-04-14', null, '2031-03-15'), 'due',
  'expiring in 30 days is due');
select tests.expect_text(membership.renewal_board_segment('active', 'year', '2031-04-15', null, '2031-03-15'), null,
  'expiring in 31 days is not due');
select tests.expect_text(membership.renewal_board_segment('active', 'year', '2031-03-14', null, '2031-03-15'), null,
  'expired yesterday but still active (job not run yet) is not due');
select tests.expect_text(membership.renewal_board_segment('active', 'lifetime', '2031-03-20', null, '2031-03-15'), null,
  'a lifetime level is never due');
select tests.expect_text(membership.renewal_board_segment('suspended', 'year', '2031-03-20', null, '2031-03-15'), null,
  'suspended members are not on the board');
select tests.expect_text(membership.renewal_board_segment('grace', 'year', '2031-03-01', null, '2031-03-15'), 'grace',
  'grace members are in grace');
select tests.expect_text(membership.renewal_board_segment('lapsed', 'year', '2031-01-10', '2031-03-01T00:00:00+08', '2031-03-15'), 'lapsed',
  'lapsed at 00:00 Manila on the 1st is lapsed this month');
select tests.expect_text(membership.renewal_board_segment('lapsed', 'year', '2031-01-10', '2031-02-28T15:59:59Z', '2031-03-15'), null,
  'lapsed at 23:59 Manila on the last day of last month is not');
select tests.expect_text(membership.renewal_board_segment('lapsed', 'year', '2030-12-31', '2031-02-10T08:00:00+08', '2031-03-15'), null,
  'a member who lapsed last month is not on the board');
select tests.expect_text(membership.renewal_board_segment('lapsed', 'year', '2030-02-10', '2030-03-15T08:00:00+08', '2031-03-15'), null,
  'the same month a year earlier is not this month');
select tests.expect_text(membership.renewal_board_segment('lapsed', 'year', '2031-01-10', null, '2031-03-15'), null,
  'lapsed without a recorded lapse is not on the board');

-- =============================================================================================
\echo '== 2. The lists of one org'
-- =============================================================================================
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token,
  email_change_token_new, email_change)
values ('00000000-0000-0000-0000-000000000000', :'platform_user', 'authenticated', 'authenticated',
  'mem075.platform@example.com', '', now(), '{}'::jsonb, '{}'::jsonb, now(), now(), '', '', '', '');
insert into membership.user_roles (user_id, role) values (:'platform_user', 'admin');

insert into membership.organizations (id, slug, name, settings) values
  (:'org_t', 'board-test-t', 'Board Test T',
   '{"membership_year": "anniversary", "grace_days": 30, "directory_enabled": false, "plan": "free"}');
insert into membership.org_roles (org_id, profile_id, role) values
  (:'org_t', :'owner_a', 'owner'),
  (:'org_t', :'admin_b', 'admin'),
  (:'org_t', :'treasurer_a', 'treasurer');
insert into membership.membership_levels (id, org_id, name, dues_centavos, period) values
  ('c0000000-0000-4000-8000-000000000751', :'org_t', 'Regular', 150050, 'year'),
  ('c0000000-0000-4000-8000-000000000752', :'org_t', 'Life', 900000, 'lifetime');

-- Fixed dates around Manila day 2031-03-15 (status set directly; the history trigger records it).
insert into membership.members (id, org_id, email, full_name, member_no, level_id, status, joined_on, expires_on) values
  ('f0000000-0000-4000-8000-000000000751', :'org_t', 'board.today@example.com', 'Tess Today Testcase', 'BTT-00001',
   'c0000000-0000-4000-8000-000000000751', 'active', '2020-01-01', '2031-03-15'),
  ('f0000000-0000-4000-8000-000000000752', :'org_t', 'board.far@example.com', 'Fe Far Testcase', 'BTT-00002',
   'c0000000-0000-4000-8000-000000000751', 'active', '2020-01-01', '2031-04-15'),
  ('f0000000-0000-4000-8000-000000000753', :'org_t', 'board.grace@example.com', 'Gino Grace Testcase', 'BTT-00003',
   'c0000000-0000-4000-8000-000000000751', 'grace', '2020-01-01', '2031-03-01'),
  ('f0000000-0000-4000-8000-000000000754', :'org_t', 'board.lapsed.now@example.com', 'Lara Lapsed Testcase', 'BTT-00004',
   'c0000000-0000-4000-8000-000000000751', 'lapsed', '2020-01-01', '2031-01-29'),
  ('f0000000-0000-4000-8000-000000000755', :'org_t', 'board.lapsed.feb@example.com', 'Paz Previous Testcase', 'BTT-00005',
   'c0000000-0000-4000-8000-000000000751', 'lapsed', '2020-01-01', '2030-12-31'),
  ('f0000000-0000-4000-8000-000000000756', :'org_t', 'board.life@example.com', 'Lito Lifetime Testcase', 'BTT-00006',
   'c0000000-0000-4000-8000-000000000752', 'active', '2020-01-01', '2031-03-20');
update membership.member_status_history set changed_at = '2031-03-02T00:05:00+08'
  where member_id = 'f0000000-0000-4000-8000-000000000754';
update membership.member_status_history set changed_at = '2031-02-28T23:59:00+08'
  where member_id = 'f0000000-0000-4000-8000-000000000755';

-- Open amount: Tess has an open ₱1,500.50 invoice with a confirmed ₱500.00 and a pending ₱200.00
-- payment, plus a paid and a void invoice (not counted). Gino owes ₱1,500.50. Lara owes nothing.
insert into membership.invoices (id, org_id, member_id, invoice_no, amount_centavos, due_on, period_start, status) values
  ('d0000000-0000-4000-8000-000000000751', :'org_t', 'f0000000-0000-4000-8000-000000000751', 'INV-75001', 150050, '2031-03-15', '2031-03-16', 'open'),
  ('d0000000-0000-4000-8000-000000000752', :'org_t', 'f0000000-0000-4000-8000-000000000751', 'INV-75002', 150050, '2030-03-15', '2030-03-16', 'paid'),
  ('d0000000-0000-4000-8000-000000000753', :'org_t', 'f0000000-0000-4000-8000-000000000751', 'INV-75003', 99900, '2031-03-15', '2031-03-17', 'void'),
  ('d0000000-0000-4000-8000-000000000754', :'org_t', 'f0000000-0000-4000-8000-000000000753', 'INV-75004', 150050, '2031-03-01', '2031-03-02', 'open');
insert into membership.payments (org_id, invoice_id, amount_centavos, method, status, confirmed_at) values
  (:'org_t', 'd0000000-0000-4000-8000-000000000751', 50000, 'gcash', 'confirmed', now()),
  (:'org_t', 'd0000000-0000-4000-8000-000000000751', 20000, 'gcash', 'pending', null);

select tests.expect_text((select string_agg(segment || ':' || member_no || ':' || level_name || ':' || expires_on || ':' || open_amount_centavos, ' | ')
  from membership.renewal_board_members(:'org_t', '2031-03-15')),
  'due:BTT-00001:Regular:2031-03-15:100050 | grace:BTT-00003:Regular:2031-03-01:150050 | lapsed:BTT-00004:Regular:2031-01-29:0',
  'three lists: expiring today is due, 31 days out, lifetime and lapsed last month are left out; open amount after payments');
select tests.expect_text((select string_agg(segment || ':' || member_no, ' | ')
  from membership.renewal_board_members(:'org_t', '2031-02-20')),
  'due:BTT-00001 | grace:BTT-00003 | lapsed:BTT-00005',
  'in February the member who lapsed on 28 Feb is in the lapsed list, the March one is not');

-- =============================================================================================
\echo '== 3. The reminder email'
-- =============================================================================================
select tests.expect_text(membership.renewal_board_reminder_subject('due', 'Board Test T', '2031-03-15'),
  'Reminder: your Board Test T membership ends on 15 Mar 2031', 'due subject');
select tests.expect_text(membership.renewal_board_reminder_subject('grace', 'Board Test T', '2031-03-01'),
  'Reminder: your Board Test T membership is in its grace period', 'grace subject');
select tests.expect_text(membership.renewal_board_reminder_subject('lapsed', 'Board Test T', '2031-01-29'),
  'Your Board Test T membership has lapsed', 'lapsed subject');
select tests.expect_text(membership.renewal_board_reminder_text('grace', 'Board Test T', 'Gino Grace Testcase', 'BTT-00003', 'Regular', '2031-03-01', 150050),
  E'Hi Gino Grace Testcase,\n\nYour Regular membership with Board Test T (member no. BTT-00003) ended on 1 Mar 2031 and is now in its grace period. Please renew soon to keep your membership.\n\n'
  || E'Amount still open: ₱1,500.50. You can pay it from your member page.\n\nThis reminder was sent by Board Test T.',
  'grace text with ₱1,500.50 and 1 Mar 2031 (same as boardReminderText())');
select tests.expect_text(membership.renewal_board_reminder_text('due', 'Board Test T', 'Tess Today Testcase', null, 'Regular', '2031-03-15', 0),
  E'Hi Tess Today Testcase,\n\nYour Regular membership with Board Test T ends on 15 Mar 2031. Please renew before then to keep it active.\n\n'
  || E'Contact us if you need your renewal invoice.\n\nThis reminder was sent by Board Test T.',
  'due text without member number or open amount');
select tests.expect_text(membership.renewal_board_reminder_text('lapsed', 'Board Test T', 'Lara Lapsed Testcase', 'BTT-00004', 'Regular', '2031-01-29', 0),
  E'Hi Lara Lapsed Testcase,\n\nYour Regular membership with Board Test T (member no. BTT-00004) has lapsed. It ended on 29 Jan 2031. Renew to have it reinstated.\n\n'
  || E'Contact us if you need your renewal invoice.\n\nThis reminder was sent by Board Test T.',
  'lapsed text');

-- =============================================================================================
\echo '== 4. Sending reminders to a list (today in Manila)'
-- =============================================================================================
select (now() at time zone 'Asia/Manila')::date as today \gset
-- Move the fixtures to today: two members due, one in grace, one lapsed this month.
update membership.members set expires_on = date :'today' where id = 'f0000000-0000-4000-8000-000000000751';
update membership.members set expires_on = date :'today' + 5 where id = 'f0000000-0000-4000-8000-000000000752';
update membership.member_status_history set changed_at = now()
  where member_id = 'f0000000-0000-4000-8000-000000000754';
update membership.member_status_history set changed_at = date_trunc('month', now() at time zone 'Asia/Manila') at time zone 'Asia/Manila' - interval '1 minute'
  where member_id = 'f0000000-0000-4000-8000-000000000755';

set local role authenticated;
select set_config('request.jwt.claim.sub', :'owner_a', true) \g /dev/null
select tests.expect_text(membership.send_renewal_board_reminders(:'org_t', 'due')::text, '2',
  'the owner queues one reminder per member due (expiring today and in 5 days)');
select set_config('request.jwt.claim.sub', :'admin_b', true) \g /dev/null
select tests.expect_text(membership.send_renewal_board_reminders(:'org_t', 'grace')::text, '1', 'an admin queues the grace list');
select tests.expect_text(membership.send_renewal_board_reminders(:'org_t', 'lapsed')::text, '1',
  'the lapsed list holds only the member who lapsed this month (not the one who lapsed last month)');
reset role;

select tests.expect_text((select string_agg(to_email || ':' || (payload ->> 'segment') || ':' || status, ' | ' order by to_email)
  from membership.outbox where org_id = :'org_t' and template = 'renewal.board_reminder'),
  'board.far@example.com:due:queued | board.grace@example.com:grace:queued | board.lapsed.now@example.com:lapsed:queued | board.today@example.com:due:queued',
  'one queued outbox row per member, to the address on the member row');
select tests.expect_text((select payload ->> 'text' from membership.outbox
  where org_id = :'org_t' and template = 'renewal.board_reminder' and to_email = 'board.grace@example.com'),
  membership.renewal_board_reminder_text('grace', 'Board Test T', 'Gino Grace Testcase', 'BTT-00003', 'Regular', '2031-03-01', 150050),
  'the stored text is the rendered reminder');
select tests.expect_count($$select count(*) from membership.audit_log
  where org_id = 'a0000000-0000-4000-8000-000000000075' and action = 'renewals.board_reminder'$$, 3,
  'one audit row per send');
select tests.expect_text((select after ->> 'queued' from membership.audit_log
  where org_id = :'org_t' and action = 'renewals.board_reminder' and after ->> 'segment' = 'due'), '2',
  'the audit row records the segment and the count');

\echo '== 5. Access'
set local role authenticated;
select set_config('request.jwt.claim.sub', :'treasurer_a', true) \g /dev/null
select tests.expect_error(format($$select membership.send_renewal_board_reminders(%L, 'grace')$$, :'org_t'),
  '42501', 'a treasurer cannot send board reminders');
select set_config('request.jwt.claim.sub', :'ana_user', true) \g /dev/null
select tests.expect_error(format($$select membership.send_renewal_board_reminders(%L, 'grace')$$, :'org_a'),
  '42501', 'a member cannot send board reminders');
select set_config('request.jwt.claim.sub', :'platform_user', true) \g /dev/null
select tests.expect_error(format($$select membership.send_renewal_board_reminders(%L, 'grace')$$, :'org_t'),
  '42501', 'a platform admin (read-only) cannot send board reminders');
select set_config('request.jwt.claim.sub', :'admin_b', true) \g /dev/null
select tests.expect_error(format($$select membership.send_renewal_board_reminders(%L, 'grace')$$, :'org_a'),
  '42501', 'another org''s admin cannot send for Org A');
select tests.expect_error(format($$select membership.send_renewal_board_reminders(%L, 'everyone')$$, :'org_t'),
  '22023', 'an unknown segment is refused');
select tests.expect_error(format($$select * from membership.renewal_board_members(%L, current_date)$$, :'org_t'),
  '42501', 'renewal_board_members() is internal');
reset role;
set local role anon;
select tests.expect_error(format($$select membership.send_renewal_board_reminders(%L, 'grace')$$, :'org_t'),
  '42501', 'anon cannot send board reminders');
reset role;
select tests.expect_count($$select count(*) from membership.outbox
  where org_id = 'a0000000-0000-4000-8000-000000000075' and template = 'renewal.board_reminder'$$, 4,
  'refused calls queued nothing');

rollback;
