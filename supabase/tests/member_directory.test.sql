-- Checks for MEM-08-5 (opt-in member directory, migration 20261210184611_member_directory.sql):
--   * the directory is off by default; an owner/admin turns it on, a member cannot;
--   * only opted-in members in good standing of the same org appear, with only the values each
--     chose (email and phone never on the public page, hidden custom/file fields never);
--   * search by name and the level and batch filters never reveal a hidden level or batch and
--     never return a member who has not opted in (checked over every search/filter combination);
--   * opting out removes the member on the next call;
--   * only the member (or an owner/admin) changes their choices, with known field keys only;
--   * who may call which function (anon: public only; directory_page: nobody).
--
-- Run on a LOCAL throwaway Postgres 16 only (see README "SQL tests"):
--   bash supabase/tests/run.sh member_directory
-- Runs in one transaction and rolls back.
--
-- Seed actors: org1 (sample-alumni, directory on) a..01: owner b..01, treasurer b..02, member b..05
--              org2 (sample-cycling, directory off) a..02: owner b..03, admin b..04, member b..06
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

create table tests.vals (k text primary key, v text not null);
grant select on tests.vals to anon, authenticated;

create function tests.val(key text) returns text language sql stable as $$
  select v from tests.vals where k = key;
$$;

-- Names in a directory result.
create function tests.names(result jsonb) returns text[] language sql immutable as $$
  select coalesce(array_agg(e ->> 'name' order by e ->> 'name'), '{}')
  from jsonb_array_elements(coalesce(result -> 'entries', '[]'::jsonb)) e;
$$;

-- The entry of one member in a directory result.
create function tests.entry(result jsonb, member_name text) returns jsonb language sql immutable as $$
  select e from jsonb_array_elements(coalesce(result -> 'entries', '[]'::jsonb)) e where e ->> 'name' = member_name;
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

create function tests.expect_names(stmt text, expected text[], label text) returns text
language plpgsql as $$
declare
  got text[];
begin
  execute stmt into got;
  if got is distinct from expected then
    raise exception 'FAIL: % -> got %, expected %', label, got, expected;
  end if;
  return 'PASS: ' || label || ' ' || expected::text;
end;
$$;

grant execute on all functions in schema tests to anon, authenticated;

insert into tests.ids values
  ('org1', 'a0000000-0000-4000-8000-000000000001'),
  ('org2', 'a0000000-0000-4000-8000-000000000002'),
  ('alumni_owner', 'b0000000-0000-4000-8000-000000000001'),
  ('alumni_treasurer', 'b0000000-0000-4000-8000-000000000002'),
  ('cycling_owner', 'b0000000-0000-4000-8000-000000000003'),
  ('alumni_member', 'b0000000-0000-4000-8000-000000000005'),
  ('cycling_member', 'b0000000-0000-4000-8000-000000000006'),
  ('regular', 'c0000000-0000-4000-8000-000000000011'),
  ('young', 'c0000000-0000-4000-8000-000000000012'),
  ('associate', 'c0000000-0000-4000-8000-000000000013'),
  ('course', 'd0000000-0000-4000-8000-000000000011'),
  ('shirt', 'd0000000-0000-4000-8000-000000000012'),
  ('diploma', 'd0000000-0000-4000-8000-000000000013');

insert into tests.ids select 'm_alumni', id from membership.members where profile_id = tests.id('alumni_member');
insert into tests.ids select 'm_cycling', id from membership.members where profile_id = tests.id('cycling_member');

-- Fixture (as the migration owner): nobody else is listed, so every result is exactly predictable.
update membership.members set directory_opt_in = false, directory_fields = '{}';
update membership.members set status = 'active'
where id in (tests.id('m_alumni'), tests.id('m_cycling')) and status in ('grace', 'lapsed', 'suspended');
update membership.profiles set phone = '0917 000 0005' where id = tests.id('alumni_member');

insert into membership.members
  (org_id, email, full_name, member_no, level_id, status, batch, joined_on, directory_opt_in, directory_fields, custom)
values
  -- Ana shows everything; the shirt (not a directory field) and diploma (file) must still stay hidden.
  (tests.id('org1'), 'dir.ana@example.com', 'Dirtest Ana Visible', 'DIR-00001', tests.id('regular'), 'active', '2010',
   '2020-06-01', true,
   array['level', 'batch', 'member_no', 'member_since', 'email', 'phone',
         'custom:' || tests.id('course'), 'custom:' || tests.id('shirt'), 'custom:' || tests.id('diploma')],
   jsonb_build_object(tests.id('course')::text, 'BS Sample Science', tests.id('shirt')::text, 'M',
                      tests.id('diploma')::text, 'org/app/file.pdf')),
  -- Ben (grace) opted in with his name only: his level and batch must never match a filter.
  (tests.id('org1'), 'dir.ben@example.com', 'Dirtest Ben Nameonly', 'DIR-00002', tests.id('young'), 'grace', '2010',
   '2021-01-01', true, '{}', '{}'),
  -- Cara did not opt in, although she picked fields: she must never appear.
  (tests.id('org1'), 'dir.cara@example.com', 'Dirtest Cara Hidden', 'DIR-00003', tests.id('associate'), 'active', '1999',
   '2019-01-01', false, array['level', 'batch', 'email'], '{}'),
  -- Dan opted in but is lapsed: not in good standing, so not listed.
  (tests.id('org1'), 'dir.dan@example.com', 'Dirtest Dan Lapsed', 'DIR-00004', tests.id('associate'), 'lapsed', '1999',
   '2018-01-01', true, array['level', 'batch'], '{}'),
  -- Eve is listed in the other org only.
  (tests.id('org2'), 'dir.eve@example.com', 'Dirtest Eve Otherorg', 'DIR-00005', 'c0000000-0000-4000-8000-000000000021',
   'active', '2010', '2020-01-01', true, array['level', 'batch'], '{}');

insert into tests.ids select 'm_ana', id from membership.members where member_no = 'DIR-00001';
insert into tests.ids select 'm_cara', id from membership.members where member_no = 'DIR-00003';
insert into tests.vals select 'alumni_name', full_name from membership.members where id = tests.id('m_alumni');

-- =============================================================================================
\echo '== 1. Off by default; owners and admins turn it on'
-- =============================================================================================
insert into membership.organizations (id, slug, name) values ('a0000000-0000-4000-8000-0000000000f5', 'sample-new-club', 'Sample New Club');
select tests.expect_true($$select (settings ->> 'directory_enabled')::boolean = false
  from membership.organizations where slug = 'sample-new-club'$$, 'a new org has the directory off');
select tests.expect_true($$select membership.public_directory('sample-new-club') is null$$,
  'public directory of a new org is off');

select set_config('request.jwt.claim.sub', tests.id('cycling_member')::text, false) \g /dev/null
set role authenticated;
select tests.expect_true($$select membership.member_directory(tests.id('org2')) is null$$,
  'org2 member: directory off returns null, not a list');
select tests.expect_rows($$update membership.organizations
  set settings = settings || '{"directory_enabled": true}' where id = tests.id('org2')$$, 0,
  'a member cannot turn the directory on');
reset role;

set role anon;
select tests.expect_true($$select membership.public_directory('sample-cycling') is null$$,
  'anon: org2 public directory is off');
reset role;

select set_config('request.jwt.claim.sub', tests.id('cycling_owner')::text, false) \g /dev/null
set role authenticated;
select tests.expect_rows($$update membership.organizations
  set settings = settings || '{"directory_enabled": true}' where id = tests.id('org2')$$, 1,
  'the owner turns the directory on');
reset role;

select set_config('request.jwt.claim.sub', tests.id('cycling_member')::text, false) \g /dev/null
set role authenticated;
select tests.expect_names($$select tests.names(membership.member_directory(tests.id('org2')))$$,
  array['Dirtest Eve Otherorg'], 'org2 member now sees org2''s directory, and only org2''s members');
reset role;
set role anon;
select tests.expect_names($$select tests.names(membership.public_directory('sample-cycling'))$$,
  array['Dirtest Eve Otherorg'], 'anon now sees org2''s public directory');
reset role;

-- =============================================================================================
\echo '== 2. Only opted-in members in good standing of the same org, with the values they chose'
-- =============================================================================================
select set_config('request.jwt.claim.sub', tests.id('alumni_member')::text, false) \g /dev/null
set role authenticated;
select tests.expect_names($$select tests.names(membership.member_directory(tests.id('org1')))$$,
  array['Dirtest Ana Visible', 'Dirtest Ben Nameonly'],
  'org1 member sees Ana and Ben only (not Cara: no opt-in; not Dan: lapsed; not Eve: other org)');
select tests.expect_true($$select membership.member_directory(tests.id('org1')) -> 'total' = '2'$$, 'total is 2');
select tests.expect_true($$select tests.entry(membership.member_directory(tests.id('org1')), 'Dirtest Ana Visible')
  = jsonb_build_object('name', 'Dirtest Ana Visible', 'level', 'Regular', 'batch', '2010', 'member_no', 'DIR-00001',
      'member_since', '2020-06-01', 'email', 'dir.ana@example.com',
      'custom', jsonb_build_array(jsonb_build_object('label', 'Course / Degree', 'value', 'BS Sample Science')))$$,
  'Ana''s entry has exactly her chosen values (shirt size: not a directory field; diploma: file; no phone: no profile)');
select tests.expect_true($$select tests.entry(membership.member_directory(tests.id('org1')), 'Dirtest Ben Nameonly')
  = '{"name": "Dirtest Ben Nameonly"}'::jsonb$$, 'Ben''s entry is his name only');
select tests.expect_true($$select membership.member_directory(tests.id('org1')) -> 'levels'
  = jsonb_build_array(jsonb_build_object('id', tests.id('regular'), 'name', 'Regular'))$$,
  'level filter options list only levels someone shows (not Ben''s Young Alumni or Cara''s Associate)');
select tests.expect_true($$select membership.member_directory(tests.id('org1')) -> 'batches' = '["2010"]'$$,
  'batch filter options list only batches someone shows (not Cara''s 1999)');
reset role;

set role anon;
select tests.expect_true($$select tests.entry(membership.public_directory('sample-alumni'), 'Dirtest Ana Visible')
  = jsonb_build_object('name', 'Dirtest Ana Visible', 'level', 'Regular', 'batch', '2010', 'member_no', 'DIR-00001',
      'member_since', '2020-06-01',
      'custom', jsonb_build_array(jsonb_build_object('label', 'Course / Degree', 'value', 'BS Sample Science')))$$,
  'public entry: Ana''s chosen values without her email');
select tests.expect_names($$select tests.names(membership.public_directory(' Sample-Alumni '))$$,
  array['Dirtest Ana Visible', 'Dirtest Ben Nameonly'], 'public directory: same members, slug trimmed and case-insensitive');
reset role;

-- =============================================================================================
\echo '== 3. Search and filters'
-- =============================================================================================
select set_config('request.jwt.claim.sub', tests.id('alumni_member')::text, false) \g /dev/null
set role authenticated;
select tests.expect_names($$select tests.names(membership.member_directory(tests.id('org1'), search => 'ana vis'))$$,
  array['Dirtest Ana Visible'], 'search by part of a name, any case');
select tests.expect_names($$select tests.names(membership.member_directory(tests.id('org1'), search => 'Cara'))$$,
  '{}', 'searching the name of a member who did not opt in finds nothing');
select tests.expect_names($$select tests.names(membership.member_directory(tests.id('org1'), search => '%'))$$,
  '{}', '% is matched literally, not as a wildcard');
select tests.expect_names($$select tests.names(membership.member_directory(tests.id('org1'), search => '_'))$$,
  '{}', '_ is matched literally, not as a wildcard');
select tests.expect_names($$select tests.names(membership.member_directory(tests.id('org1'), level_id => tests.id('regular')))$$,
  array['Dirtest Ana Visible'], 'level filter: Ana (shows Regular)');
select tests.expect_names($$select tests.names(membership.member_directory(tests.id('org1'), level_id => tests.id('young')))$$,
  '{}', 'level filter does not reveal Ben''s hidden level');
select tests.expect_names($$select tests.names(membership.member_directory(tests.id('org1'), batch => ' 2010 '))$$,
  array['Dirtest Ana Visible'], 'batch filter: Ana only, Ben''s batch is hidden');
select tests.expect_names($$select tests.names(membership.member_directory(tests.id('org1'), level_id => tests.id('associate')))$$,
  '{}', 'level filter: Cara''s level never returns Cara');
select tests.expect_names($$select tests.names(membership.member_directory(tests.id('org1'), batch => '1999'))$$,
  '{}', 'batch filter: Cara''s batch never returns Cara');
select tests.expect_names($$select tests.names(membership.member_directory(tests.id('org1'), search => 'dirtest', page => 2))$$,
  '{}', 'page 2 of 2 results is empty');
reset role;

\echo '-- every search and filter combination, both directories: Cara never appears'
create function tests.cara_seen() returns bigint language plpgsql as $$
declare
  n bigint := 0;
  s text;
  lvl uuid;
  b text;
  p integer;
  r jsonb;
begin
  foreach s in array array[null, '', 'Cara', 'cara hidden', 'Dirtest', 'Hidden', 'e'] loop
    foreach lvl in array array[null, tests.id('regular'), tests.id('associate'), tests.id('young')] loop
      foreach b in array array[null, '1999', '2010'] loop
        foreach p in array array[1, 2] loop
          r := case when current_user = 'anon'
            then membership.public_directory('sample-alumni', s, lvl, b, p)
            else membership.member_directory(tests.id('org1'), s, lvl, b, p) end;
          n := n + (select count(*) from jsonb_array_elements(r -> 'entries') e where e ->> 'name' like '%Cara%');
          n := n + (case when r::text like '%Cara%' or r::text like '%dir.cara%' or r::text like '%Associate%' then 1 else 0 end);
        end loop;
      end loop;
    end loop;
  end loop;
  return n;
end;
$$;
grant execute on function tests.cara_seen() to anon, authenticated;

select set_config('request.jwt.claim.sub', tests.id('alumni_member')::text, false) \g /dev/null
set role authenticated;
select tests.expect_true($$select tests.cara_seen() = 0$$,
  'members directory: 168 search/filter/page combinations never mention Cara, her email or her level');
reset role;
set role anon;
select tests.expect_true($$select tests.cara_seen() = 0$$,
  'public directory: 168 search/filter/page combinations never mention Cara, her email or her level');
reset role;
select set_config('request.jwt.claim.sub', tests.id('alumni_owner')::text, false) \g /dev/null
set role authenticated;
select tests.expect_true($$select tests.cara_seen() = 0$$, 'even the org owner''s directory never lists Cara');
reset role;

-- =============================================================================================
\echo '== 4. A member opts in, chooses fields, and opts out'
-- =============================================================================================
select set_config('request.jwt.claim.sub', tests.id('alumni_member')::text, false) \g /dev/null
set role authenticated;
select tests.expect_rows($$update membership.members set directory_opt_in = true, directory_fields = '{phone, batch}'
  where id = tests.id('m_alumni')$$, 1, 'the member opts in and chooses phone and batch');
select tests.expect_true($$select (tests.entry(membership.member_directory(tests.id('org1')), m.full_name) - 'batch')
  = jsonb_build_object('name', m.full_name, 'phone', '0917 000 0005')
  from membership.members m where m.id = tests.id('m_alumni')$$,
  'the member now appears with their phone (and batch when set)');
reset role;
set role anon;
select tests.expect_true($$select tests.entry(membership.public_directory('sample-alumni'), tests.val('alumni_name')) ->> 'phone' is null
  and tests.entry(membership.public_directory('sample-alumni'), tests.val('alumni_name')) is not null$$,
  'public page lists the member but never their phone');
reset role;

set role authenticated;
select tests.expect_rows($$update membership.members set directory_opt_in = false where id = tests.id('m_alumni')$$, 1,
  'the member opts out');
select tests.expect_true($$select not (m.full_name = any (tests.names(membership.member_directory(tests.id('org1')))))
  from membership.members m where m.id = tests.id('m_alumni')$$,
  'opted out: gone from the members directory on the next call');
reset role;
set role anon;
select tests.expect_true($$select not (tests.val('alumni_name') = any (tests.names(membership.public_directory('sample-alumni'))))$$,
  'opted out: gone from the public directory on the next call');
reset role;

-- =============================================================================================
\echo '== 5. Who can change directory choices'
-- =============================================================================================
select set_config('request.jwt.claim.sub', tests.id('alumni_member')::text, false) \g /dev/null
set role authenticated;
select tests.expect_error($$update membership.members set directory_fields = '{password}' where id = tests.id('m_alumni')$$,
  '23514', 'unknown field keys are refused');
select tests.expect_error($$update membership.members set directory_fields = '{custom:not-a-uuid}' where id = tests.id('m_alumni')$$,
  '23514', 'custom keys must be custom:<uuid>');
select tests.expect_rows($$update membership.members set directory_opt_in = true where id = tests.id('m_cara')$$, 0,
  'a member cannot opt another member in (RLS: not their row)');
reset role;

select set_config('request.jwt.claim.sub', tests.id('alumni_treasurer')::text, false) \g /dev/null
set role authenticated;
select tests.expect_error($$update membership.members set directory_opt_in = true where id = tests.id('m_cara')$$,
  '42501', 'a treasurer cannot opt a member in');
select tests.expect_error($$update membership.members set directory_fields = '{email}' where id = tests.id('m_ana')$$,
  '42501', 'a treasurer cannot change a member''s directory fields');
reset role;

-- =============================================================================================
\echo '== 6. Who can call which function'
-- =============================================================================================
set role anon;
select tests.expect_error($$select membership.member_directory(tests.id('org1'))$$, '42501',
  'anon cannot call the members-only directory');
select tests.expect_error($$select membership.directory_page(tests.id('org1'), null, null, null, true, 1)$$, '42501',
  'anon cannot call directory_page');
select tests.expect_error($$select count(*) from membership.members$$, '42501', 'anon still cannot read members');
reset role;

select set_config('request.jwt.claim.sub', tests.id('alumni_member')::text, false) \g /dev/null
set role authenticated;
select tests.expect_error($$select membership.directory_page(tests.id('org1'), null, null, null, true, 1)$$, '42501',
  'a signed-in user cannot call directory_page with contact details');
select tests.expect_error($$select membership.member_directory(tests.id('org2'))$$, '42501',
  'a member of org1 cannot open org2''s members directory');
reset role;

update membership.members set status = 'suspended' where id = tests.id('m_alumni');
set role authenticated;
select tests.expect_error($$select membership.member_directory(tests.id('org1'))$$, '42501',
  'a suspended (not in good standing) member cannot open the members directory');
reset role;

select set_config('request.jwt.claim.sub', tests.id('alumni_treasurer')::text, false) \g /dev/null
set role authenticated;
select tests.expect_names($$select tests.names(membership.member_directory(tests.id('org1')))$$,
  array['Dirtest Ana Visible', 'Dirtest Ben Nameonly'], 'an officer without a member row can open it');
reset role;

-- =============================================================================================
\echo '== 7. Turning the directory off hides it again'
-- =============================================================================================
select set_config('request.jwt.claim.sub', tests.id('alumni_owner')::text, false) \g /dev/null
set role authenticated;
select tests.expect_rows($$update membership.organizations
  set settings = settings || '{"directory_enabled": false}' where id = tests.id('org1')$$, 1, 'the owner turns it off');
select tests.expect_true($$select membership.member_directory(tests.id('org1')) is null$$, 'members directory is off');
reset role;
set role anon;
select tests.expect_true($$select membership.public_directory('sample-alumni') is null$$, 'public directory is off');
select tests.expect_true($$select membership.public_directory('no-such-club') is null$$, 'unknown club returns null');
reset role;

rollback;

\echo '== ALL CHECKS PASSED'
