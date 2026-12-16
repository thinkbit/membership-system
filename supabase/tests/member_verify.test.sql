-- Checks for MEM-08-2 (public member verify page, migration 20261210174321_member_verify.sql):
-- an anonymous visitor gets only name, level and active/lapsed for a member number in that org;
-- unknown numbers, other orgs' numbers and members without a card (applied, pending payment,
-- rejected, archived) return nothing; anon still cannot read the members table.
--
-- Run on a LOCAL throwaway Postgres 16 only (see README "SQL tests"):
--   bash supabase/tests/run.sh member_verify
-- Runs in one transaction and rolls back.
--
-- Seed: org1 sample-alumni (a..01), org2 sample-cycling (a..02).
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned

begin;

create schema tests;
grant usage on schema tests to anon, authenticated;

create table tests.nums (k text primary key, v text not null);
grant select on tests.nums to anon, authenticated;

-- A fresh client key per call, so the MEM-08-3 rate limit never interferes with these checks.
create function tests.client_key() returns text language sql volatile as $$
  select encode(sha256(convert_to(gen_random_uuid()::text, 'UTF8')), 'hex');
$$;

create function tests.num(key text) returns text language sql stable as $$
  select v from tests.nums where k = key;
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

grant execute on all functions in schema tests to anon, authenticated;

-- One member number per status in org1 (written as a superuser so every status has a number).
insert into tests.nums
select 'org1_' || s.status, m.member_no
from (values ('active'), ('grace'), ('lapsed'), ('suspended'), ('archived')) s(status)
cross join lateral (
  select member_no from membership.members
  where org_id = 'a0000000-0000-4000-8000-000000000001' and status = s.status and member_no is not null
  order by member_no limit 1
) m;

-- Members without a card normally have no number yet; give them one to prove they stay hidden.
update membership.members set member_no = 'TEST-PENDING'
where id = (select id from membership.members
            where org_id = 'a0000000-0000-4000-8000-000000000001' and status = 'pending_payment' limit 1);
update membership.members set member_no = 'TEST-APPLIED'
where id = (select id from membership.members
            where org_id = 'a0000000-0000-4000-8000-000000000001' and status = 'applied' limit 1);

insert into tests.nums
select 'org2_active', member_no from membership.members
where org_id = 'a0000000-0000-4000-8000-000000000002' and status = 'active' and member_no is not null
order by member_no limit 1;

\echo '== 0. Setup sanity'
select tests.expect_count($$select count(*) from tests.nums$$, 6, 'fixture member numbers found');

-- =============================================================================================
\echo '== 1. Anonymous visitor'
-- =============================================================================================
select set_config('request.jwt.claim.sub', '', false) \g /dev/null
set role anon;

select tests.expect_true($$select standing = 'active' and full_name <> '' and level_name <> ''
  from membership.verify_member('sample-alumni', tests.num('org1_active'), tests.client_key())$$, 'active member shows active');
select tests.expect_true($$select standing = 'active'
  from membership.verify_member('sample-alumni', tests.num('org1_grace'), tests.client_key())$$, 'grace period member shows active');
select tests.expect_true($$select standing = 'lapsed'
  from membership.verify_member('sample-alumni', tests.num('org1_lapsed'), tests.client_key())$$, 'lapsed member shows lapsed');
select tests.expect_true($$select standing = 'lapsed'
  from membership.verify_member('sample-alumni', tests.num('org1_suspended'), tests.client_key())$$, 'suspended member shows lapsed');

select tests.expect_count($$select count(*) from membership.verify_member('sample-alumni', tests.num('org1_archived'), tests.client_key())$$, 0,
  'archived member is not found');
select tests.expect_count($$select count(*) from membership.verify_member('sample-alumni', 'TEST-PENDING', tests.client_key())$$, 0,
  'pending payment member is not found');
select tests.expect_count($$select count(*) from membership.verify_member('sample-alumni', 'TEST-APPLIED', tests.client_key())$$, 0,
  'applicant is not found');
select tests.expect_count($$select count(*) from membership.verify_member('sample-alumni', 'SAA-99999', tests.client_key())$$, 0,
  'unknown member number is not found');
select tests.expect_count($$select count(*) from membership.verify_member('sample-alumni', '', tests.client_key())$$, 0,
  'empty member number is not found');
select tests.expect_count($$select count(*) from membership.verify_member('sample-alumni', repeat('A', 500), tests.client_key())$$, 0,
  'very long member number is not found');
select tests.expect_count($$select count(*) from membership.verify_member('no-such-club', tests.num('org1_active'), tests.client_key())$$, 0,
  'unknown org slug is not found');
select tests.expect_count($$select count(*) from membership.verify_member('sample-cycling', tests.num('org1_active'), tests.client_key())$$, 0,
  'org1 member number is not found under org2');
select tests.expect_count($$select count(*) from membership.verify_member('sample-cycling', tests.num('org2_active'), tests.client_key())$$, 1,
  'org2 member is found under org2');
select tests.expect_count($$select count(*) from membership.verify_member(' SAMPLE-ALUMNI ', lower(tests.num('org1_active')) || ' ', tests.client_key())$$, 1,
  'slug and member number match ignoring case and spaces');
select tests.expect_count($$select count(*) from membership.verify_member('sample-alumni', '%', tests.client_key())$$, 0,
  'wildcard characters are not patterns');

-- Only the three public values come back.
select tests.expect_true($$select pg_get_function_result('membership.verify_member(text, text, text)'::regprocedure)
  = 'TABLE(full_name text, level_name text, standing text)'$$, 'function result is name, level and standing only');

-- The members table itself stays closed to anon.
select tests.expect_error($$select count(*) from membership.members$$, '42501', 'anon still cannot read members');
select tests.expect_error($$select count(*) from membership.invoices$$, '42501', 'anon still cannot read invoices');
reset role;

-- =============================================================================================
\echo '== 2. Signed-in users get the same narrow answer'
-- =============================================================================================
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000006', false) \g /dev/null
set role authenticated;
select tests.expect_true($$select standing = 'active'
  from membership.verify_member('sample-alumni', tests.num('org1_active'), tests.client_key())$$, 'a member of another org can verify');
reset role;

rollback;

\echo '== ALL CHECKS PASSED'
