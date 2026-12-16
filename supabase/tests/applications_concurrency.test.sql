-- Checks for MEM-04-3 (join & applications: Test): approvals running AT THE SAME TIME, in real
-- parallel database sessions opened with dblink (migration 20261209121939).
--   * 10 owners/admins approving 10 different applications at once get 10 different member
--     numbers and 10 different invoice numbers, with no gaps
--   * 10 visitors joining an auto-approve level at once get 10 different member numbers
--   * the "level is full" check stays exact under the same race: 5 parallel joins for a level
--     with 3 seats give 3 members; the other 2 wait in the queue with the reason
--   * approving ONE application twice at once (double-click, two tabs) creates one member, one
--     invoice and one email; the second call fails with AP001
-- Run with: bash supabase/tests/run.sh applications_concurrency (local throwaway Postgres only).
--
-- Unlike the other test files this one COMMITS its fixtures, because other sessions cannot see
-- uncommitted rows. run.sh creates a fresh database for every file, so nothing leaks into other
-- tests. dblink connects back to the same database as the same superuser over the default local
-- socket (dbname/user only, no password in this file); a server that refuses that local login
-- fails here with a connection error, not a FAIL.
--
-- To make the calls really overlap, the main session holds a row lock (the Org A member_no
-- counter, or the application row) while it sends every call, waits until all of them are
-- blocked on that lock, then releases it so they race.
--
-- Org A = sample-alumni (a..01, "Sample Alumni Association"): review level Associate c..13
-- (₱300/year), auto level Regular c..11 (₱500/year). Org A owner b..01.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned

create extension if not exists dblink;

create schema tests;
grant usage on schema tests to anon, authenticated;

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

-- Runs in the parallel sessions: one review call as the given user, returning 'ok' or the error
-- code instead of raising, so the main session can collect every outcome.
create function tests.try_review(app uuid, actor uuid) returns text
language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', actor::text, true);
  set local role authenticated;
  perform membership.review_application(app, 'approve');
  return 'ok';
exception when others then
  return sqlstate;
end;
$$;

-- Runs in the parallel sessions: one public join as anon. The auto-approve trigger runs inside it.
create function tests.try_join(n int, level uuid default 'c0000000-0000-4000-8000-000000000011') returns text
language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  set local role anon;
  insert into membership.applications (org_id, applicant_name, applicant_email, level_id, consent_at, privacy_notice_version)
  values ('a0000000-0000-4000-8000-000000000001', 'Parallel Joiner ' || n, 'parallel.joiner.' || n || '@example.com',
          level, now(), '2026-12-v1');
  return 'ok';
exception when others then
  return sqlstate;
end;
$$;

-- Opens n connections named c1..cn to this database.
create function tests.open_sessions(n int) returns void
language plpgsql as $$
begin
  for i in 1..n loop
    perform dblink_connect('c' || i, format('dbname=%s user=%s', current_database(), current_user));
  end loop;
end;
$$;

create function tests.close_sessions() returns void
language plpgsql as $$
declare
  c text;
begin
  foreach c in array coalesce(dblink_get_connections(), '{}') loop
    perform dblink_disconnect(c);
  end loop;
end;
$$;

-- Waits (up to 10 s) until n other sessions are blocked waiting for a lock.
create function tests.wait_for_blocked(n int) returns void
language plpgsql as $$
begin
  for i in 1..200 loop
    if (select count(*) from pg_stat_activity
        where datname = current_database() and pid <> pg_backend_pid() and wait_event_type = 'Lock') >= n then
      return;
    end if;
    perform pg_sleep(0.05);
  end loop;
  raise exception 'FAIL: only some of the % parallel calls reached the lock', n;
end;
$$;

-- Collects the result of every open connection (one row each).
create function tests.collect(n int) returns table (session text, outcome text)
language plpgsql as $$
begin
  for i in 1..n loop
    session := 'c' || i;
    select r.v into outcome from dblink_get_result('c' || i) as r (v text);
    return next;
    -- Clears the end-of-results marker so the connection can run the next query.
    perform * from dblink_get_result('c' || i) as r (v text);
  end loop;
end;
$$;

-- Fixtures (committed): 10 submitted applications on the review level, and one for the double
-- approval. The extra Org A admin b..07 approves too, so two different officers race.
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change)
values ('00000000-0000-0000-0000-000000000000', 'b0000000-0000-4000-8000-000000000007', 'authenticated',
  'authenticated', 'alumni.admin@example.com', '', now(), '{}', '{}', now(), now(), '', '', '', '');
insert into membership.org_roles (org_id, profile_id, role)
values ('a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000007', 'admin');

insert into membership.applications (id, org_id, applicant_name, applicant_email, level_id, consent_at, privacy_notice_version)
select ('e1000000-0000-4000-8000-0000000000' || lpad(i::text, 2, '0'))::uuid, 'a0000000-0000-4000-8000-000000000001',
  'Racing Applicant ' || i, 'racing.applicant.' || i || '@example.com', 'c0000000-0000-4000-8000-000000000013', now(), '2026-12-v1'
from generate_series(1, 11) as i;

create table tests.before as
select (select value from membership.org_counters where org_id = 'a0000000-0000-4000-8000-000000000001' and name = 'member_no') as member_no,
       (select value from membership.org_counters where org_id = 'a0000000-0000-4000-8000-000000000001' and name = 'invoice_no') as invoice_no;

select tests.expect_count($$select count(*) from membership.applications where id::text like 'e1000000%' and status = 'submitted'$$,
  11, 'the 11 fixtures are submitted (review level, no auto-approve)');

\echo '== 1. 10 approvals at the same time'
select tests.open_sessions(10) \g /dev/null
begin;
-- Every approval needs this row to take its member number: they all queue behind it.
select 1 from membership.org_counters
  where org_id = 'a0000000-0000-4000-8000-000000000001' and name = 'member_no' for update \g /dev/null
select dblink_send_query('c' || i, format('select tests.try_review(%L, %L)',
         'e1000000-0000-4000-8000-0000000000' || lpad(i::text, 2, '0'),
         case when i % 2 = 0 then 'b0000000-0000-4000-8000-000000000001' else 'b0000000-0000-4000-8000-000000000007' end))
  from generate_series(1, 10) as i \g /dev/null
select tests.wait_for_blocked(10) \g /dev/null
commit;
create table tests.round1 as select * from tests.collect(10);

select tests.expect_count($$select count(*) from tests.round1 where outcome = 'ok'$$, 10, 'all 10 parallel approvals succeed');
select tests.expect_count($$select count(*) from membership.applications where id::text like 'e1000000%' and status = 'approved'$$,
  10, '10 applications are approved');
select tests.expect_count($$select count(distinct m.member_no) from membership.members m
  join membership.applications a on a.member_id = m.id where a.id::text like 'e1000000%'$$,
  10, '10 different member numbers');
select tests.expect_count($$select count(*) from membership.members m
  join membership.applications a on a.member_id = m.id, tests.before b
  where a.id::text like 'e1000000%'
    and m.member_no in (select 'SAA-' || lpad((b.member_no + g)::text, 5, '0') from generate_series(1, 10) g)$$,
  10, 'the numbers are the next 10 of Org A''s counter, no gaps or repeats');
select tests.expect_count($$select count(distinct i.invoice_no) from membership.invoices i
  join membership.applications a on a.member_id = i.member_id where a.id::text like 'e1000000%'$$,
  10, '10 different invoice numbers');
select tests.expect_count($$select o.value - b.member_no from membership.org_counters o, tests.before b
  where o.org_id = 'a0000000-0000-4000-8000-000000000001' and o.name = 'member_no'$$,
  10, 'the member_no counter moved by exactly 10');

\echo '== 2. One application approved twice at the same time (double-click, two tabs)'
begin;
-- Both calls wait on the application row lock that decide_application takes.
select 1 from membership.applications where id = 'e1000000-0000-4000-8000-000000000011' for update \g /dev/null
select dblink_send_query('c' || i, format('select tests.try_review(%L, %L)', 'e1000000-0000-4000-8000-000000000011',
         case i when 1 then 'b0000000-0000-4000-8000-000000000001' else 'b0000000-0000-4000-8000-000000000007' end))
  from generate_series(1, 2) as i \g /dev/null
select tests.wait_for_blocked(2) \g /dev/null
commit;
create table tests.round2 as select * from tests.collect(2);

select tests.expect_count($$select count(*) from tests.round2 where outcome = 'ok'$$, 1, 'exactly one of the two calls succeeds');
select tests.expect_count($$select count(*) from tests.round2 where outcome = 'AP001'$$, 1, 'the other one is told it was already decided (AP001)');
select tests.expect_count($$select count(*) from membership.members where email = 'racing.applicant.11@example.com'$$,
  1, 'one member');
select tests.expect_count($$select count(*) from membership.invoices i join membership.members m on m.id = i.member_id
  where m.email = 'racing.applicant.11@example.com'$$, 1, 'one invoice');
select tests.expect_count($$select count(*) from membership.outbox where to_email = 'racing.applicant.11@example.com'$$,
  1, 'one approval email');
select tests.expect_count($$select o.value - b.member_no from membership.org_counters o, tests.before b
  where o.org_id = 'a0000000-0000-4000-8000-000000000001' and o.name = 'member_no'$$,
  11, 'the losing call used up no member number');

\echo '== 3. 10 visitors join an auto-approve level at the same time'
create table tests.before_join as
select value as member_no from membership.org_counters
  where org_id = 'a0000000-0000-4000-8000-000000000001' and name = 'member_no';
begin;
select 1 from membership.org_counters
  where org_id = 'a0000000-0000-4000-8000-000000000001' and name = 'member_no' for update \g /dev/null
select dblink_send_query('c' || i, format('select tests.try_join(%s)', i)) from generate_series(1, 10) as i \g /dev/null
select tests.wait_for_blocked(10) \g /dev/null
commit;
create table tests.round3 as select * from tests.collect(10);

select tests.expect_count($$select count(*) from tests.round3 where outcome = 'ok'$$, 10, 'all 10 parallel joins are saved');
select tests.expect_count($$select count(*) from membership.applications
  where applicant_email like 'parallel.joiner.%@example.com' and status = 'approved' and auto_approve_error is null$$,
  10, 'all 10 are approved at once, none falls back to the queue');
select tests.expect_count($$select count(distinct m.member_no) from membership.members m
  where m.email like 'parallel.joiner.%@example.com' and m.status = 'pending_payment'$$, 10, '10 different member numbers');
select tests.expect_count($$select count(*) from membership.members m, tests.before_join b
  where m.email like 'parallel.joiner.%@example.com'
    and m.member_no in (select 'SAA-' || lpad((b.member_no + g)::text, 5, '0') from generate_series(1, 10) g)$$,
  10, 'the numbers are the next 10 of Org A''s counter');

\echo '== 4. The level-full check under the same race'
-- An auto-approve level with 3 seats (committed, so the parallel sessions see it).
insert into membership.membership_levels (id, org_id, name, dues_centavos, period, approval, max_members, sort_order)
values ('c0000000-0000-4000-8000-0000000000f1', 'a0000000-0000-4000-8000-000000000001', 'Founding Circle', 100000, 'year', 'auto', 3, 99);
begin;
select 1 from membership.org_counters
  where org_id = 'a0000000-0000-4000-8000-000000000001' and name = 'member_no' for update \g /dev/null
select dblink_send_query('c' || i, format('select tests.try_join(%s, %L)', 100 + i, 'c0000000-0000-4000-8000-0000000000f1'))
  from generate_series(1, 5) as i \g /dev/null
-- The first join takes the level's lock and waits on the counter; the others wait on the level.
select tests.wait_for_blocked(5) \g /dev/null
commit;
create table tests.round4 as select * from tests.collect(5);

select tests.expect_count($$select count(*) from tests.round4 where outcome = 'ok'$$, 5, 'all 5 applications are saved');
select tests.expect_count($$select count(*) from membership.members
  where level_id = 'c0000000-0000-4000-8000-0000000000f1'$$, 3, 'only 3 members for the 3 seats');
select tests.expect_count($$select count(*) from membership.applications where level_id = 'c0000000-0000-4000-8000-0000000000f1'
  and status = 'submitted' and auto_approve_error like 'The level "Founding Circle" is full%'$$,
  2, 'the other 2 wait in the queue with "level is full"');

select tests.close_sessions() \g /dev/null
