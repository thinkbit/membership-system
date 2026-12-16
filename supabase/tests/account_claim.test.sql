-- Checks for MEM-02-2 (account claim): membership.claim_my_memberships() links an imported member
-- row to the signed-in user only when the user's CONFIRMED email matches it, once per org.
--
-- Run on a LOCAL throwaway Postgres 16 only: bash supabase/tests/run.sh account_claim
-- Runs in one transaction and rolls back.
--
-- Seed: org1 (sample-alumni) a..01, org2 (sample-cycling) a..02.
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

grant execute on all functions in schema tests to anon, authenticated;

-- Fake users (all @example.com). Confirmed unless noted.
insert into auth.users (id, email, email_confirmed_at) values
  ('c0000000-0000-4000-8000-0000000000c1', 'Juan@Example.com',          now()), -- confirmed, mixed case
  ('c0000000-0000-4000-8000-0000000000c2', 'pedro@example.com',         null),  -- NOT confirmed
  ('c0000000-0000-4000-8000-0000000000c3', 'maria.other@example.com',   now()), -- different email
  ('c0000000-0000-4000-8000-0000000000c4', 'rosa@example.com',          now()); -- row already claimed

-- Imported member rows (status 'applied': no member number or seat needed).
create temp table lvl as
select
  (select id from membership.membership_levels where org_id = 'a0000000-0000-4000-8000-000000000001' order by sort_order limit 1) as org1,
  (select id from membership.membership_levels where org_id = 'a0000000-0000-4000-8000-000000000002' order by sort_order limit 1) as org2;

insert into membership.members (id, org_id, email, full_name, level_id, status, profile_id)
select v.id::uuid, v.org_id::uuid, v.email, v.full_name,
       case when v.org_id = 'a0000000-0000-4000-8000-000000000001' then lvl.org1 else lvl.org2 end,
       'applied', v.profile_id::uuid
from lvl, (values
  ('d0000000-0000-4000-8000-0000000000d1', 'a0000000-0000-4000-8000-000000000001', 'juan@example.com',  'Juan Sample',  null),
  ('d0000000-0000-4000-8000-0000000000d2', 'a0000000-0000-4000-8000-000000000002', 'JUAN@example.com',  'Juan Sample',  null), -- org2, other case
  ('d0000000-0000-4000-8000-0000000000d3', 'a0000000-0000-4000-8000-000000000002', 'juan.work@example.com', 'Juan Sample', null), -- org2, other email
  ('d0000000-0000-4000-8000-0000000000d4', 'a0000000-0000-4000-8000-000000000001', 'pedro@example.com', 'Pedro Sample', null),
  ('d0000000-0000-4000-8000-0000000000d5', 'a0000000-0000-4000-8000-000000000001', 'maria@example.com', 'Maria Sample', null),
  ('d0000000-0000-4000-8000-0000000000d6', 'a0000000-0000-4000-8000-000000000002', 'rosa@example.com',  'Rosa Sample',  'b0000000-0000-4000-8000-000000000005')
) as v(id, org_id, email, full_name, profile_id);

-- Lito already owns a row in org1 under another address; an imported row with his sign-in
-- email in the same org must not become his second membership there.
insert into auth.users (id, email, email_confirmed_at)
values ('c0000000-0000-4000-8000-0000000000c5', 'lito@example.com', now());
insert into membership.members (id, org_id, email, full_name, level_id, status, profile_id)
select v.id::uuid, 'a0000000-0000-4000-8000-000000000001', v.email, 'Lito Sample', lvl.org1, 'applied', v.profile_id::uuid
from lvl, (values
  ('d0000000-0000-4000-8000-0000000000d7', 'lito.old@example.com', 'c0000000-0000-4000-8000-0000000000c5'),
  ('d0000000-0000-4000-8000-0000000000d8', 'lito@example.com',     null)
) as v(id, email, profile_id);

\echo '== 1. Before claiming, Juan sees no member row'
select set_config('request.jwt.claim.sub', 'c0000000-0000-4000-8000-0000000000c1', false) \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from membership.members$$, 0, 'unclaimed rows are hidden from Juan');

\echo '== 2. Juan (confirmed email) claims one row per org, case-insensitively'
select tests.expect_count($$select membership.claim_my_memberships()$$, 2, 'claim links his rows in org1 and org2');
select tests.expect_count($$select count(*) from membership.members$$, 2, 'Juan now sees his memberships');
select tests.expect_count($$select membership.claim_my_memberships()$$, 0, 'claiming again links nothing more');
reset role;
select tests.expect_count(
  $$select count(*) from membership.members where id = 'd0000000-0000-4000-8000-0000000000d3' and profile_id is null$$,
  1, 'a row with another email in the same org stays unclaimed');

\echo '== 2b. Never a second row in the same org'
select set_config('request.jwt.claim.sub', 'c0000000-0000-4000-8000-0000000000c5', false) \g /dev/null
set role authenticated;
select tests.expect_count($$select membership.claim_my_memberships()$$, 0, 'Lito already has an org1 row: nothing claimed');
reset role;
select tests.expect_count(
  $$select count(*) from membership.members where id = 'd0000000-0000-4000-8000-0000000000d8' and profile_id is null$$,
  1, 'the imported org1 row stays unclaimed');

\echo '== 3. An unconfirmed email claims nothing'
select set_config('request.jwt.claim.sub', 'c0000000-0000-4000-8000-0000000000c2', false) \g /dev/null
set role authenticated;
select tests.expect_count($$select membership.claim_my_memberships()$$, 0, 'unconfirmed email: no claim');
select tests.expect_count($$select count(*) from membership.members$$, 0, 'unconfirmed user sees no member row');
reset role;
select tests.expect_count(
  $$select count(*) from membership.members where id = 'd0000000-0000-4000-8000-0000000000d4' and profile_id is null$$,
  1, 'Pedro''s row stays unclaimed');

\echo '== 4. A different email claims nothing'
select set_config('request.jwt.claim.sub', 'c0000000-0000-4000-8000-0000000000c3', false) \g /dev/null
set role authenticated;
select tests.expect_count($$select membership.claim_my_memberships()$$, 0, 'different email: no claim');
reset role;
select tests.expect_count(
  $$select count(*) from membership.members where id = 'd0000000-0000-4000-8000-0000000000d5' and profile_id is null$$,
  1, 'Maria''s row stays unclaimed');

\echo '== 5. A row claimed by someone else is never taken over'
select set_config('request.jwt.claim.sub', 'c0000000-0000-4000-8000-0000000000c4', false) \g /dev/null
set role authenticated;
select tests.expect_count($$select membership.claim_my_memberships()$$, 0, 'already-claimed row: no claim');
reset role;
select tests.expect_count(
  $$select count(*) from membership.members where id = 'd0000000-0000-4000-8000-0000000000d6' and profile_id = 'b0000000-0000-4000-8000-000000000005'$$,
  1, 'Rosa''s row keeps its original owner');

\echo '== 6. Signed-out callers cannot claim'
select set_config('request.jwt.claim.sub', '', false) \g /dev/null
set role anon;
select tests.expect_error($$select membership.claim_my_memberships()$$, '42501', 'anon cannot call claim_my_memberships');
reset role;

rollback;
