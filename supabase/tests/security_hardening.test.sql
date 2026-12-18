-- Checks for MEM-SEC (migration *_security_hardening.sql):
--   1. every table in schema membership has RLS on and at least one policy (new tables included);
--      no API role has direct grants on the rate limit tables;
--   2. hit_rate_limit(): 10 attempts per action per visitor per minute, the 11th is refused, keys
--      and actions are counted separately, bad input is rejected, the table is not readable;
--   3. every storage bucket is private and has a size limit and a type allow-list;
--   4. org-logos: anyone can read only an org's current logo, never list the bucket or read an old
--      logo; owners/admins read all their org's logos.
--
-- Run on a LOCAL throwaway Postgres 16 only (see README "SQL tests"):
--   bash supabase/tests/run.sh security_hardening
-- Runs in one transaction and rolls back.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned

begin;

create schema tests;
grant usage on schema tests to anon, authenticated;

create function tests.key(seed text) returns text language sql immutable as $$
  select encode(sha256(convert_to(seed, 'UTF8')), 'hex');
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

-- Calls hit_rate_limit n times and returns how many calls were allowed.
create function tests.allowed_of(action text, client_key text, n integer) returns integer
language plpgsql as $$
declare
  ok integer := 0;
begin
  for i in 1..n loop
    if membership.hit_rate_limit(action, client_key) then ok := ok + 1; end if;
  end loop;
  return ok;
end;
$$;

grant execute on all functions in schema tests to anon, authenticated;

-- =============================================================================================
\echo '== 1. RLS on every table, with at least one policy'
-- =============================================================================================
select tests.expect_count($$
  select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'membership' and c.relkind in ('r', 'p') and not c.relrowsecurity$$, 0,
  'no membership table has RLS off');

select tests.expect_count($$
  select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'membership' and c.relkind in ('r', 'p')
    and not exists (select 1 from pg_policies p where p.schemaname = 'membership' and p.tablename = c.relname)$$, 0,
  'every membership table has at least one policy');

select tests.expect_true($$select exists (select 1 from pg_policies
  where schemaname = 'membership' and tablename = 'verify_rate_limits' and permissive = 'RESTRICTIVE' and qual = 'false')$$,
  'verify_rate_limits has a deny-all policy');
select tests.expect_true($$select exists (select 1 from pg_policies
  where schemaname = 'membership' and tablename = 'rate_limits' and permissive = 'RESTRICTIVE' and qual = 'false')$$,
  'rate_limits has a deny-all policy');

select tests.expect_count($$select count(*) from information_schema.role_table_grants
  where table_schema = 'membership' and table_name in ('rate_limits', 'verify_rate_limits')
    and grantee in ('anon', 'authenticated', 'PUBLIC')$$, 0,
  'no API role has grants on the rate limit tables');

select tests.expect_true($$select (p.prosecdef and p.proconfig @> array['search_path=""'])
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'membership' and p.proname = 'hit_rate_limit'$$,
  'hit_rate_limit is SECURITY DEFINER with an empty search_path');

-- =============================================================================================
\echo '== 2. hit_rate_limit'
-- =============================================================================================
select set_config('request.jwt.claim.sub', '', false) \g /dev/null
set role anon;

select tests.expect_count($$select tests.allowed_of('sign_in_code', tests.key('visitor-a'), 10)$$, 10,
  'first 10 sign-in attempts in a minute are allowed');
select tests.expect_true($$select membership.hit_rate_limit('sign_in_code', tests.key('visitor-a')) = false$$,
  'the 11th sign-in attempt in the minute is refused');
select tests.expect_true($$select membership.hit_rate_limit('sign_in_code', tests.key('visitor-a')) = false$$,
  'the 12th is refused too');
select tests.expect_true($$select membership.hit_rate_limit('sign_in_code', tests.key('visitor-b'))$$,
  'another visitor is not affected');
select tests.expect_true($$select membership.hit_rate_limit('sign_in_verify', tests.key('visitor-a'))$$,
  'another action is counted separately');

select tests.expect_count($$select tests.allowed_of('join', tests.key('visitor-c'), 11)$$, 10,
  'join form: 10 of 11 attempts allowed');
select tests.expect_count($$select tests.allowed_of('directory_search', tests.key('visitor-c'), 11)$$, 10,
  'directory search: 10 of 11 attempts allowed');
select tests.expect_count($$select tests.allowed_of('sign_in_google', tests.key('visitor-c'), 11)$$, 10,
  'Google sign-in: 10 of 11 attempts allowed');
select tests.expect_count($$select tests.allowed_of('sign_in_verify', tests.key('visitor-c'), 11)$$, 10,
  'code check: 10 of 11 attempts allowed');

select tests.expect_error($$select membership.hit_rate_limit('unknown_action', tests.key('x'))$$, '22023',
  'unknown action is rejected (no caller-chosen limits)');
select tests.expect_error($$select membership.hit_rate_limit('join', '127.0.0.1')$$, '22023',
  'a raw IP is rejected as client key');
select tests.expect_error($$select membership.hit_rate_limit('join', null)$$, '22023',
  'a missing client key is rejected');

select tests.expect_error($$select count(*) from membership.rate_limits$$, '42501',
  'anon cannot read rate_limits');
select tests.expect_error($$delete from membership.rate_limits$$, '42501',
  'anon cannot delete rate_limits rows (reset its own counter)');
reset role;

select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
set role authenticated;
select tests.expect_error($$select count(*) from membership.rate_limits$$, '42501',
  'a signed-in user cannot read rate_limits');
select tests.expect_error($$select count(*) from membership.verify_rate_limits$$, '42501',
  'a signed-in user cannot read verify_rate_limits');
reset role;

select tests.expect_true($$select not exists (select 1 from membership.rate_limits
  where key_hash !~ '^[0-9a-f]{64}$')$$, 'only hashed keys are stored');

-- Old windows are cleaned up.
insert into membership.rate_limits (action, key_hash, window_start, hits)
values ('join', tests.key('old'), now() - interval '2 hours', 3);
select membership.hit_rate_limit('join', tests.key('cleanup')) \g /dev/null
select tests.expect_count($$select count(*) from membership.rate_limits where key_hash = tests.key('old')$$, 0,
  'counters older than an hour are deleted');

-- =============================================================================================
\echo '== 3. Storage buckets: private, size limit, type allow-list'
-- =============================================================================================
select tests.expect_count($$select count(*) from storage.buckets$$, 4, 'four buckets exist');
select tests.expect_count($$select count(*) from storage.buckets where public is distinct from false$$, 0,
  'every bucket is private');
select tests.expect_count($$select count(*) from storage.buckets
  where file_size_limit is null or file_size_limit <= 0 or file_size_limit > 5242880$$, 0,
  'every bucket has a size limit of at most 5 MB');
select tests.expect_count($$select count(*) from storage.buckets
  where allowed_mime_types is null or cardinality(allowed_mime_types) = 0
     or not allowed_mime_types <@ array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']$$, 0,
  'every bucket allows only jpg/png/webp/pdf');
select tests.expect_true($$select file_size_limit = 2097152 and allowed_mime_types @> array['image/png']
  and not allowed_mime_types @> array['application/pdf'] from storage.buckets where id = 'org-logos'$$,
  'org-logos: 2 MB, images only');
select tests.expect_true($$select file_size_limit = 2097152 and not allowed_mime_types @> array['application/pdf']
  from storage.buckets where id = 'member-photos'$$, 'member-photos: 2 MB, images only');

-- =============================================================================================
\echo '== 4. org-logos read access'
-- =============================================================================================
update membership.organizations set logo_path = 'a0000000-0000-4000-8000-000000000001/current.png'
where id = 'a0000000-0000-4000-8000-000000000001';
insert into storage.objects (bucket_id, name) values
  ('org-logos', 'a0000000-0000-4000-8000-000000000001/current.png'),
  ('org-logos', 'a0000000-0000-4000-8000-000000000001/old.png'),
  ('org-logos', 'a0000000-0000-4000-8000-000000000002/unused.png');

select set_config('request.jwt.claim.sub', '', false) \g /dev/null
set role anon;
select tests.expect_count($$select count(*) from storage.objects where bucket_id = 'org-logos'$$, 1,
  'anon sees only the current logo (cannot list the bucket)');
select tests.expect_count($$select count(*) from storage.objects
  where bucket_id = 'org-logos' and name = 'a0000000-0000-4000-8000-000000000001/old.png'$$, 0,
  'anon cannot read a replaced logo');
reset role;

-- Org1 owner sees every org1 logo, but not org2's unused file.
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from storage.objects
  where bucket_id = 'org-logos' and name like 'a0000000-0000-4000-8000-000000000001/%'$$, 2,
  'org owner reads all of their org logos');
select tests.expect_count($$select count(*) from storage.objects
  where bucket_id = 'org-logos' and name = 'a0000000-0000-4000-8000-000000000002/unused.png'$$, 0,
  'org owner cannot read another org''s unused logo');
reset role;

-- A path pointing into another org's folder is never a "current logo".
select tests.expect_true($$select membership.is_current_org_logo('a0000000-0000-4000-8000-000000000001/current.png')$$,
  'is_current_org_logo: current logo');
select tests.expect_true($$select not membership.is_current_org_logo('a0000000-0000-4000-8000-000000000001/old.png')$$,
  'is_current_org_logo: old logo');
select tests.expect_true($$select not membership.is_current_org_logo(null)$$, 'is_current_org_logo: null');

-- =============================================================================================
\echo '== 5. No personal data in database log lines'
-- =============================================================================================
-- No function in the schema puts sqlerrm (which can quote emails) into a RAISE WARNING/NOTICE/LOG.
select tests.expect_count($$
  select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'membership'
    and p.prosrc ~* 'raise\s+(warning|notice|log|info)[^;]*sqlerrm'$$, 0,
  'no RAISE WARNING/NOTICE/LOG/INFO logs sqlerrm');

rollback;
