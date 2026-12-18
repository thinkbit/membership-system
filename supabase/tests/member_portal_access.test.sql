-- Checks for MEM-08-3 (member portal & card: Test). Who can reach which rows of this module:
--   * a member reads only their own member row, their own profile and their own profile photo;
--     another org's member rows and photos (and other members of the same org) return nothing;
--   * a member cannot change their own email, status, level, member number or expiry date;
--   * member photos are stored in a private bucket (2 MB, JPG/PNG/WebP) that anon cannot read;
--   * the public verify lookup returns only name, level and active/lapsed, only within the slug's
--     org, at most 30 times per client key per 10 minutes (migration
--     20261210180512_verify_rate_limit.sql), and anon still cannot read members or profiles.
--
-- Run on a LOCAL throwaway Postgres 16 only (see README "SQL tests"):
--   bash supabase/tests/run.sh member_portal_access
-- Runs in one transaction and rolls back (now() is fixed for the whole run, so the rate-limit
-- window cannot roll over in the middle of a check).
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
create table tests.vals (k text primary key, v text not null);
grant select on tests.vals to anon, authenticated;

create function tests.id(key text) returns uuid language sql stable as $$
  select v from tests.ids where k = key;
$$;

create function tests.val(key text) returns text language sql stable as $$
  select v from tests.vals where k = key;
$$;

-- A fixed fake client key (what the page sends: hex SHA-256 of the visitor IP).
create function tests.key(label text) returns text language sql immutable as $$
  select encode(sha256(convert_to('mem-08-3-test:' || label, 'UTF8')), 'hex');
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
  ('cycling_owner', 'b0000000-0000-4000-8000-000000000003'),
  ('alumni_member', 'b0000000-0000-4000-8000-000000000005'),
  ('cycling_member', 'b0000000-0000-4000-8000-000000000006');

insert into tests.ids
select 'm_alumni', id from membership.members where profile_id = tests.id('alumni_member');
insert into tests.ids
select 'm_cycling', id from membership.members where profile_id = tests.id('cycling_member');
insert into tests.ids
select 'm_alumni_other', id from membership.members
where org_id = tests.id('org1') and profile_id is null and member_no is not null order by member_no limit 1;

-- Both seed members must be in good standing with a number for the verify checks.
update membership.members set status = 'active'
where id in (tests.id('m_alumni'), tests.id('m_cycling')) and status <> 'active'
  and status in ('grace', 'lapsed', 'suspended');

insert into tests.ids
select 'other_level', l.id from membership.membership_levels l
join membership.members m on m.id = tests.id('m_alumni')
where l.org_id = tests.id('org1') and l.id <> m.level_id order by l.name limit 1;

insert into tests.vals
select 'no_alumni', member_no from membership.members where id = tests.id('m_alumni');
insert into tests.vals
select 'no_cycling', member_no from membership.members where id = tests.id('m_cycling');

-- One photo per member (written as the Storage API would, bypassing RLS), plus an org logo.
insert into storage.objects (bucket_id, name) values
  ('member-photos', tests.id('org1') || '/' || tests.id('m_alumni') || '/own.jpg'),
  ('member-photos', tests.id('org1') || '/' || tests.id('m_alumni_other') || '/same-org.png'),
  ('member-photos', tests.id('org2') || '/' || tests.id('m_cycling') || '/other-org.webp'),
  ('org-logos', tests.id('org1') || '/logo.png');
-- MEM-SEC: org-logos is private; anyone may read only an org's current logo.
update membership.organizations set logo_path = tests.id('org1') || '/logo.png' where id = tests.id('org1');

\echo '== 0. Setup sanity'
select tests.expect_count($$select count(*) from tests.ids where k like 'm\_%' or k = 'other_level'$$, 4,
  'fixture member rows and a second org1 level found');
select tests.expect_count($$select count(*) from tests.vals$$, 2, 'fixture member numbers found');
select tests.expect_count($$select count(*) from membership.members
  where id in (tests.id('m_alumni'), tests.id('m_cycling')) and status = 'active'$$, 2,
  'both fixture members are active');

-- =============================================================================================
\echo '== 1. A member reads only their own member row, profile and photo'
-- =============================================================================================
select set_config('request.jwt.claim.sub', tests.id('alumni_member')::text, false) \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from membership.members$$, 1, 'member sees exactly one member row');
select tests.expect_count($$select count(*) from membership.members where id = tests.id('m_alumni')$$, 1,
  'that row is their own');
select tests.expect_count($$select count(*) from membership.members where org_id = tests.id('org2')$$, 0,
  'another org''s member rows return nothing');
select tests.expect_count($$select count(*) from membership.members where id = tests.id('m_alumni_other')$$, 0,
  'another member of the same org returns nothing');
select tests.expect_count($$select count(*) from membership.profiles$$, 1, 'member sees exactly one profile');
select tests.expect_count($$select count(*) from membership.profiles where id = tests.id('alumni_member')$$, 1,
  'that profile is their own');
select tests.expect_count($$select count(*) from membership.profiles where id = tests.id('cycling_member')$$, 0,
  'another org''s member profile returns nothing');
select tests.expect_count($$select count(*) from storage.objects where bucket_id = 'member-photos'$$, 1,
  'member sees exactly one member photo');
select tests.expect_count($$select count(*) from storage.objects where bucket_id = 'member-photos'
  and name like '%/own.jpg'$$, 1, 'that photo is their own');
select tests.expect_count($$select count(*) from storage.objects where bucket_id = 'member-photos'
  and name like tests.id('org2') || '/%'$$, 0, 'another org''s member photos return nothing');
select tests.expect_count($$select count(*) from storage.objects where bucket_id = 'member-photos'
  and name like '%/same-org.png'$$, 0, 'another member''s photo in the same org returns nothing');
select tests.expect_count($$select count(*) from membership.member_status_history
  where member_id <> tests.id('m_alumni')$$, 0, 'status history of other members returns nothing');
reset role;

-- The other org's member, the other way round.
select set_config('request.jwt.claim.sub', tests.id('cycling_member')::text, false) \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from membership.members where org_id = tests.id('org1')$$, 0,
  'org2 member reads no org1 member rows');
select tests.expect_count($$select count(*) from membership.profiles where id = tests.id('alumni_member')$$, 0,
  'org2 member reads no org1 member profile');
select tests.expect_count($$select count(*) from storage.objects where bucket_id = 'member-photos'
  and name like tests.id('org1') || '/%'$$, 0, 'org2 member reads no org1 member photos');
select tests.expect_count($$select count(*) from storage.objects where bucket_id = 'member-photos'$$, 1,
  'org2 member sees only their own photo');
reset role;

-- Officers of org2 see their own org's photos, never org1's.
select set_config('request.jwt.claim.sub', tests.id('cycling_owner')::text, false) \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from storage.objects where bucket_id = 'member-photos'
  and name like tests.id('org1') || '/%'$$, 0, 'org2 owner reads no org1 member photos');
select tests.expect_count($$select count(*) from membership.members where org_id = tests.id('org1')$$, 0,
  'org2 owner reads no org1 member rows');
reset role;

-- =============================================================================================
\echo '== 2. Photo uploads go only to the member''s own private folder'
-- =============================================================================================
select tests.expect_true($$select public = false and file_size_limit = 2097152
  and allowed_mime_types @> array['image/jpeg', 'image/png', 'image/webp']
  and array_length(allowed_mime_types, 1) = 3
  from storage.buckets where id = 'member-photos'$$,
  'member-photos bucket is private, 2 MB, JPG/PNG/WebP only');

select set_config('request.jwt.claim.sub', tests.id('alumni_member')::text, false) \g /dev/null
set role authenticated;
select tests.expect_rows(format($$insert into storage.objects (bucket_id, name)
  values ('member-photos', '%s/%s/new.png')$$, tests.id('org1'), tests.id('m_alumni')), 1,
  'member uploads into own folder');
select tests.expect_error(format($$insert into storage.objects (bucket_id, name)
  values ('member-photos', '%s/%s/x.png')$$, tests.id('org2'), tests.id('m_cycling')), '42501',
  'member cannot upload into another org''s member folder');
select tests.expect_error(format($$insert into storage.objects (bucket_id, name)
  values ('member-photos', '%s/%s/x.png')$$, tests.id('org1'), tests.id('m_alumni_other')), '42501',
  'member cannot upload into another member''s folder in the same org');
select tests.expect_error(format($$insert into storage.objects (bucket_id, name)
  values ('member-photos', '%s/x.png')$$, tests.id('org1')), '42501',
  'member cannot upload into the org root');
select tests.expect_rows($$delete from storage.objects where bucket_id = 'member-photos'
  and name like tests.id('org2') || '/%'$$, 0, 'member cannot delete another org''s photos');
reset role;

set role anon;
select tests.expect_count($$select count(*) from storage.objects where bucket_id = 'member-photos'$$, 0,
  'signed-out visitor reads no member photos');
select tests.expect_count($$select count(*) from storage.objects where bucket_id = 'org-logos'$$, 1,
  'the current org logo stays readable');
reset role;

-- =============================================================================================
\echo '== 3. A member cannot change email, status, level, member number or expiry date'
-- =============================================================================================
select set_config('request.jwt.claim.sub', tests.id('alumni_member')::text, false) \g /dev/null
set role authenticated;
select tests.expect_error($$update membership.members set email = 'someone.else@example.com'
  where id = tests.id('m_alumni')$$, '42501', 'member cannot change own member email');
select tests.expect_error($$update membership.members set status = 'suspended' where id = tests.id('m_alumni')$$,
  '42501', 'member cannot change own status');
select tests.expect_error($$update membership.members set level_id = tests.id('other_level')
  where id = tests.id('m_alumni')$$, '42501', 'member cannot change own level');
select tests.expect_error($$update membership.members set member_no = 'SAA-99999'
  where id = tests.id('m_alumni')$$, '42501', 'member cannot change own member number');
select tests.expect_error($$update membership.members set expires_on = date '2099-12-31'
  where id = tests.id('m_alumni')$$, '42501', 'member cannot change own expiry date');
select tests.expect_error($$update membership.profiles set email = 'someone.else@example.com'
  where id = tests.id('alumni_member')$$, '42501', 'member cannot change own profile email');
reset role;

select tests.expect_count($$select count(*) from membership.members
  where id = tests.id('m_alumni') and status = 'active' and member_no = tests.val('no_alumni')$$, 1,
  'own member row unchanged');

-- =============================================================================================
\echo '== 4. Verify lookup: three values only, the slug''s org only, signed-out cannot read members'
-- =============================================================================================
set role anon;
select tests.expect_true($$select full_name <> '' and level_name <> '' and standing = 'active'
  from membership.verify_member('sample-alumni', tests.val('no_alumni'), tests.key('a'))$$,
  'active member of org1 is found under org1');
select tests.expect_count($$select count(*) from membership.verify_member('sample-alumni', tests.val('no_cycling'),
  tests.key('a'))$$, 0, 'org2 member number under org1 slug is not found');
select tests.expect_count($$select count(*) from membership.verify_member('sample-cycling', tests.val('no_alumni'),
  tests.key('a'))$$, 0, 'org1 member number under org2 slug is not found');
select tests.expect_true($$select pg_get_function_result('membership.verify_member(text, text, text)'::regprocedure)
  = 'TABLE(full_name text, level_name text, standing text)'$$, 'lookup returns only name, level and standing');
select tests.expect_true($$select to_regprocedure('membership.verify_member(text, text)') is null$$,
  'the old lookup without a rate limit is gone');
select tests.expect_error($$select count(*) from membership.members$$, '42501', 'signed-out visitor cannot read members');
select tests.expect_error($$select count(*) from membership.profiles$$, '42501', 'signed-out visitor cannot read profiles');
select tests.expect_error($$select count(*) from membership.verify_rate_limits$$, '42501',
  'signed-out visitor cannot read the rate-limit table');
reset role;

-- =============================================================================================
\echo '== 5. Verify lookup is rate-limited per client key'
-- =============================================================================================
-- Rows older than an hour are cleaned up by the next lookup.
insert into membership.verify_rate_limits (key_hash, window_start, hits)
values (tests.key('old'), now() - interval '2 hours', 5);

set role anon;
select tests.expect_error($$select * from membership.verify_member('sample-alumni', 'SAA-00001', 'not-a-hash')$$,
  '22023', 'a malformed client key is refused');
select tests.expect_error($$select * from membership.verify_member('sample-alumni', 'SAA-00001', null)$$,
  '22023', 'a missing client key is refused');
-- Key "a" already made 3 lookups in section 4; 27 more reach the limit of 30.
select tests.expect_count($$select count(*) from generate_series(1, 27) g
  cross join lateral (select count(*) from membership.verify_member('sample-alumni',
    'SAA-' || lpad(g::text, 5, '0'), tests.key('a'))) v$$, 27,
  'lookups 4 to 30 from one client are answered');
select tests.expect_error($$select * from membership.verify_member('sample-alumni', tests.val('no_alumni'), tests.key('a'))$$,
  'VR001', 'lookup 31 from the same client is refused');
select tests.expect_error($$select * from membership.verify_member('sample-cycling', tests.val('no_cycling'), tests.key('a'))$$,
  'VR001', 'the limit is per client across orgs');
select tests.expect_true($$select standing = 'active'
  from membership.verify_member('sample-alumni', tests.val('no_alumni'), tests.key('b'))$$,
  'another client is still answered');
reset role;

select tests.expect_count($$select hits from membership.verify_rate_limits where key_hash = tests.key('a')$$, 30,
  'refused lookups are not counted past the limit');
select tests.expect_count($$select count(*) from membership.verify_rate_limits where key_hash = tests.key('old')$$, 0,
  'counters older than an hour are deleted');
select tests.expect_count($$select count(*) from membership.verify_rate_limits
  where key_hash !~ '^[0-9a-f]{64}$'$$, 0, 'only hashed client keys are stored, never raw IPs');

rollback;

\echo '== ALL CHECKS PASSED'
