-- Checks for MEM-08-1 (member portal core, migration 20261210164216_member_portal_profile.sql):
-- a member reads only their own member row and invoices (dashboard + open invoices), edits only
-- the display name, phone and photo of their own profile, a phone like 'abc' is rejected, and the
-- photo path must be in the member's own member-photos folder.
--
-- Run on a LOCAL throwaway Postgres 16 only (see README "SQL tests"):
--   bash supabase/tests/run.sh member_portal
-- Runs in one transaction and rolls back.
--
-- Seed actors: org1 (sample-alumni) a..01: owner b..01, treasurer b..02, member b..05
--              org2 (sample-cycling) a..02: owner b..03, admin b..04, member b..06
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned

begin;

create schema tests;
grant usage on schema tests to anon, authenticated;

create table tests.ids (k text primary key, v uuid not null);
grant select on tests.ids to anon, authenticated;

create function tests.id(key text) returns uuid language sql stable as $$
  select v from tests.ids where k = key;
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

create function tests.expect_rows(stmt text, expected bigint, label text) returns text
language plpgsql as $$
declare
  n bigint;
begin
  execute stmt;
  get diagnostics n = row_count;
  if n <> expected then
    raise exception 'FAIL: % -> % rows affected, expected %', label, n, expected;
  end if;
  return 'PASS: ' || label || ' (' || n || ' rows)';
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

insert into tests.ids values
  ('org1', 'a0000000-0000-4000-8000-000000000001'),
  ('org2', 'a0000000-0000-4000-8000-000000000002'),
  ('alumni_owner', 'b0000000-0000-4000-8000-000000000001'),
  ('alumni_treasurer', 'b0000000-0000-4000-8000-000000000002'),
  ('alumni_member', 'b0000000-0000-4000-8000-000000000005'),
  ('cycling_member', 'b0000000-0000-4000-8000-000000000006');

insert into tests.ids
select 'm_alumni', id from membership.members where profile_id = tests.id('alumni_member');
insert into tests.ids
select 'm_cycling', id from membership.members where profile_id = tests.id('cycling_member');
insert into tests.ids
select 'm_alumni_other', id from membership.members
where org_id = tests.id('org1') and profile_id is null and member_no is not null order by member_no limit 1;

-- Known open dues for the alumni member: two open invoices and one paid one (written as the
-- server would, bypassing RLS). Another member of the same org also has an open invoice.
insert into membership.invoices (org_id, member_id, invoice_no, amount_centavos, due_on, period_start, status)
values
  (tests.id('org1'), tests.id('m_alumni'), 'TEST-0001', 125050, current_date + 10, date '2031-01-01', 'open'),
  (tests.id('org1'), tests.id('m_alumni'), 'TEST-0002', 50000, current_date + 40, date '2032-01-01', 'open'),
  (tests.id('org1'), tests.id('m_alumni'), 'TEST-0003', 99999, current_date - 30, date '2033-01-01', 'paid'),
  (tests.id('org1'), tests.id('m_alumni_other'), 'TEST-0004', 70000, current_date + 5, date '2031-01-01', 'open');

\echo '== 0. Setup sanity'
select tests.expect_count($$select count(*) from tests.ids where k like 'm\_%'$$, 3, 'fixture member rows found');
select tests.expect_true($$select exists (select 1 from pg_trigger where tgname = 'profiles_guard_write')$$,
  'profiles_guard_write trigger exists');

-- =============================================================================================
\echo '== 1. Dashboard reads: own member row and own invoices only'
-- =============================================================================================
select set_config('request.jwt.claim.sub', tests.id('alumni_member')::text, false) \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from membership.members$$, 1, 'member sees exactly one member row');
select tests.expect_count($$select count(*) from membership.members where id = tests.id('m_alumni_other')$$, 0,
  'member cannot read another member of the same org by id');
select tests.expect_count($$select count(*) from membership.members where id = tests.id('m_cycling')$$, 0,
  'member cannot read a member of another org by id');
select tests.expect_count($$select coalesce(sum(amount_centavos), 0) from membership.invoices
  where member_id = tests.id('m_alumni') and status = 'open' and invoice_no like 'TEST-%'$$, 175050,
  'open dues total for own member row: 1,250.50 + 500.00');
select tests.expect_count($$select count(*) from membership.invoices where member_id = tests.id('m_alumni_other')$$, 0,
  'member cannot read another member''s invoices');
select tests.expect_count($$select count(*) from membership.invoices where member_id <> tests.id('m_alumni')$$, 0,
  'every visible invoice is the member''s own');
select tests.expect_count($$select count(*) from membership.membership_levels l
  join membership.members m on m.level_id = l.id and m.org_id = l.org_id
  where m.id = tests.id('m_alumni')$$, 1, 'member can read their own level');
reset role;

-- =============================================================================================
\echo '== 2. Profile edits: display name and phone'
-- =============================================================================================
select set_config('request.jwt.claim.sub', tests.id('alumni_member')::text, false) \g /dev/null
set role authenticated;
select tests.expect_rows($$update membership.profiles set display_name = '  Ana S. Sample  ', phone = '+63 917 555 0101'
  where id = tests.id('alumni_member')$$, 1, 'member updates own display name and phone');
select tests.expect_count($$select count(*) from membership.profiles
  where id = tests.id('alumni_member') and display_name = 'Ana S. Sample' and phone = '+63 917 555 0101'$$, 1,
  'display name is stored trimmed');
select tests.expect_rows($$update membership.profiles set display_name = '   ' where id = tests.id('alumni_member')$$, 1,
  'blank display name is accepted');
select tests.expect_count($$select count(*) from membership.profiles
  where id = tests.id('alumni_member') and display_name is null$$, 1, 'blank display name is stored as null');
select tests.expect_error($$update membership.profiles set phone = 'abc' where id = tests.id('alumni_member')$$,
  '23514', 'phone "abc" is rejected');
select tests.expect_error($$update membership.profiles set email = 'someone.else@example.com'
  where id = tests.id('alumni_member')$$, '42501', 'member cannot change own profile email');
select tests.expect_error($$update membership.profiles set created_at = now() - interval '1 year'
  where id = tests.id('alumni_member')$$, '42501', 'member cannot change created_at');
select tests.expect_rows($$update membership.profiles set display_name = 'Hacked', phone = '09170000000'
  where id = tests.id('cycling_member')$$, 0, 'member cannot update another profile');
reset role;

select tests.expect_count($$select count(*) from membership.profiles
  where id = tests.id('cycling_member') and display_name = 'Hacked'$$, 0, 'other profile unchanged');

-- =============================================================================================
\echo '== 3. Profile photo path must be in the member''s own folder'
-- =============================================================================================
select set_config('request.jwt.claim.sub', tests.id('alumni_member')::text, false) \g /dev/null
set role authenticated;
select tests.expect_rows(format($$update membership.profiles set photo_path = '%s/%s/1b2c.jpg'
  where id = tests.id('alumni_member')$$, tests.id('org1'), tests.id('m_alumni')), 1,
  'member sets photo to a file in own folder');
select tests.expect_error(format($$update membership.profiles set photo_path = '%s/%s/photo.webp'
  where id = tests.id('alumni_member')$$, tests.id('org2'), tests.id('m_cycling')), '42501',
  'photo path in another member''s folder (other org) is rejected');
select tests.expect_error(format($$update membership.profiles set photo_path = '%s/%s/x.jpg'
  where id = tests.id('alumni_member')$$, tests.id('org1'), tests.id('m_alumni_other')), '42501',
  'photo path in another member''s folder (same org) is rejected');
select tests.expect_error(format($$update membership.profiles set photo_path = '%s/%s/x.jpg'
  where id = tests.id('alumni_member')$$, tests.id('org2'), tests.id('m_alumni')), '42501',
  'own member id under another org''s folder is rejected');
select tests.expect_error(format($$update membership.profiles set photo_path = '%s/%s/../x.jpg'
  where id = tests.id('alumni_member')$$, tests.id('org1'), tests.id('m_alumni')), '42501',
  'extra path segments are rejected');
select tests.expect_error($$update membership.profiles set photo_path = 'not-a-path'
  where id = tests.id('alumni_member')$$, '42501', 'malformed photo path is rejected');
select tests.expect_rows($$update membership.profiles set photo_path = null where id = tests.id('alumni_member')$$, 1,
  'member removes own photo');
reset role;

-- An officer without a member row cannot point their photo at a member's file either.
select set_config('request.jwt.claim.sub', tests.id('alumni_treasurer')::text, false) \g /dev/null
set role authenticated;
select tests.expect_error(format($$update membership.profiles set photo_path = '%s/%s/x.jpg'
  where id = tests.id('alumni_treasurer')$$, tests.id('org1'), tests.id('m_alumni')), '42501',
  'officer cannot use a member''s photo folder for their own profile');
select tests.expect_rows($$update membership.profiles set display_name = 'Tess Treasurer'
  where id = tests.id('alumni_treasurer')$$, 1, 'officer still edits own display name');
reset role;

-- Server-side code (service role / SECURITY DEFINER) is not restricted by the guard.
select tests.expect_rows($$update membership.profiles set email = 'alumni.member@example.com'
  where id = tests.id('alumni_member')$$, 1, 'privileged role may still update email');

rollback;

\echo '== ALL CHECKS PASSED'
