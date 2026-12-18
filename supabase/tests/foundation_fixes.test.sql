-- RLS / function checks for 20261207020000_foundation_fixes.sql.
--
-- Run on a LOCAL throwaway Postgres 16 only (never on a Supabase project):
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/00_local_supabase_stub.sql \
--        -f supabase/migrations/20261207000000_init_membership_schema.sql \
--        -f supabase/migrations/20261207010000_data_foundation.sql \
--        -f supabase/migrations/20261207020000_foundation_fixes.sql \
--        -f supabase/seed.sql \
--        -f supabase/tests/foundation_fixes.test.sql
-- Every check prints "PASS: ..."; the first failure aborts with "FAIL: ...". Runs in one
-- transaction and rolls back, so it can be re-run.
--
-- Seed actors: org1 (alumni) a..01: owner b..01, treasurer b..02, member b..05
--              org2 (cycling) a..02: owner b..03, admin b..04, member b..06
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned

begin;

-- ---------------------------------------------------------------------------------------------
-- Test helpers (security invoker: they run as whatever role is active)
-- ---------------------------------------------------------------------------------------------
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

create function tests.expect_ok(stmt text, label text) returns text
language plpgsql as $$
begin
  execute stmt;
  return 'PASS: ' || label;
exception when others then
  raise exception 'FAIL: % -> % %', label, sqlstate, sqlerrm;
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

-- Affected-row count of an UPDATE/DELETE (RLS filters silently instead of raising).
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

grant execute on all functions in schema tests to anon, authenticated;

-- Fixture ids
insert into tests.ids values
  ('org1', 'a0000000-0000-4000-8000-000000000001'),
  ('org2', 'a0000000-0000-4000-8000-000000000002'),
  ('alumni_owner', 'b0000000-0000-4000-8000-000000000001'),
  ('alumni_treasurer', 'b0000000-0000-4000-8000-000000000002'),
  ('cycling_owner', 'b0000000-0000-4000-8000-000000000003'),
  ('cycling_admin', 'b0000000-0000-4000-8000-000000000004'),
  ('alumni_member', 'b0000000-0000-4000-8000-000000000005'),
  ('cycling_member', 'b0000000-0000-4000-8000-000000000006'),
  ('platform_admin', 'b0000000-0000-4000-8000-000000000099');

insert into tests.ids
select 'm_alumni', id from membership.members where profile_id = tests.id('alumni_member');
insert into tests.ids
select 'm_cycling', id from membership.members where profile_id = tests.id('cycling_member');
insert into tests.ids
select 'm_alumni_other', id from membership.members
where org_id = tests.id('org1') and profile_id is null order by member_no nulls last limit 1;

-- A platform admin (read-only across orgs).
insert into auth.users (id, email, raw_user_meta_data)
values (tests.id('platform_admin'), 'platform.admin@example.com', '{"full_name": "Pat Platform"}');
insert into membership.user_roles (user_id, role) values (tests.id('platform_admin'), 'admin');

-- Existing files (written by the storage service / server, i.e. bypassing RLS).
insert into storage.objects (bucket_id, name) values
  ('member-photos', tests.id('org1') || '/' || tests.id('m_alumni') || '/photo.webp'),
  ('member-photos', tests.id('org2') || '/' || tests.id('m_cycling') || '/photo.webp'),
  ('payment-proofs', tests.id('org1') || '/' || tests.id('m_alumni') || '/proof-1.jpg'),
  ('payment-proofs', tests.id('org1') || '/' || tests.id('m_alumni_other') || '/proof-2.jpg'),
  ('payment-proofs', tests.id('org2') || '/' || tests.id('m_cycling') || '/proof-3.pdf'),
  ('custom-field-files', tests.id('org2') || '/' || tests.id('m_cycling') || '/cert.pdf'),
  ('org-logos', tests.id('org1') || '/logo.png');
-- MEM-SEC: org-logos is private; anyone may read only an org's current logo.
update membership.organizations set logo_path = tests.id('org1') || '/logo.png' where id = tests.id('org1');

\echo '== 0. Setup sanity'
select tests.expect_count($$select count(*) from tests.ids where k like 'm\_%'$$, 3, 'fixture member rows found');
select tests.expect_count($$select count(*) from storage.buckets
  where (id in ('org-logos', 'member-photos') and file_size_limit = 2097152
         and allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'])
     or (id = 'custom-field-files' and file_size_limit = 5242880
         and allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
     -- MEM-06-3: payment proofs are JPG, PNG or PDF only (20261211012805_dues_payments_test_fixes.sql).
     or (id = 'payment-proofs' and file_size_limit = 5242880
         and allowed_mime_types = array['image/jpeg', 'image/png', 'application/pdf'])$$,
  4, 'four buckets with size and mime limits');
select tests.expect_count($$select count(*) from storage.buckets where public$$, 0, 'no bucket is public (MEM-SEC: org-logos is private too)');

-- =============================================================================================
\echo '== 1. Outbox'
-- =============================================================================================
select set_config('request.jwt.claim.sub', tests.id('alumni_member')::text, false) \g /dev/null
set role authenticated;
select tests.expect_error($$insert into membership.outbox (org_id, to_email, template)
  values (tests.id('org1'), 'anyone@example.com', 'spam')$$, '42501', 'member cannot insert outbox (own org)');
select tests.expect_count($$select count(*) from membership.outbox$$, 0, 'member cannot read outbox');
reset role;

select set_config('request.jwt.claim.sub', tests.id('alumni_treasurer')::text, false) \g /dev/null
set role authenticated;
select tests.expect_ok($$insert into membership.outbox (org_id, to_email, template)
  values (tests.id('org1'), 'alumni.member@example.com', 'invoice_issued')$$, 'treasurer can queue outbox in own org');
select tests.expect_error($$insert into membership.outbox (org_id, to_email, template)
  values (tests.id('org2'), 'cycling.member@example.com', 'invoice_issued')$$, '42501', 'treasurer cannot queue outbox in another org');
select tests.expect_error($$insert into membership.outbox (org_id, to_email, template, status, sent_at)
  values (tests.id('org1'), 'alumni.member@example.com', 'invoice_issued', 'sent', now())$$, '42501', 'officer cannot insert already-sent rows');
reset role;

select set_config('request.jwt.claim.sub', tests.id('cycling_admin')::text, false) \g /dev/null
set role authenticated;
select tests.expect_ok($$insert into membership.outbox (org_id, to_email, template)
  values (tests.id('org2'), 'cycling.member@example.com', 'welcome')$$, 'admin can queue outbox in own org');
reset role;

-- =============================================================================================
\echo '== 2. Audit log'
-- =============================================================================================
select set_config('request.jwt.claim.sub', tests.id('alumni_owner')::text, false) \g /dev/null
set role authenticated;
select tests.expect_error($$insert into membership.audit_log (org_id, actor_id, action)
  values (tests.id('org1'), tests.id('alumni_owner'), 'forged.action')$$, '42501', 'owner cannot insert audit_log directly');
select tests.expect_ok($$select membership.log_audit(tests.id('org1'), 'member.updated', 'members',
  tests.id('m_alumni_other'), '{"batch": "2001"}', '{"batch": "2002"}')$$, 'owner can log_audit in own org');
select tests.expect_error($$select membership.log_audit(tests.id('org2'), 'member.updated', 'members',
  tests.id('m_cycling'), null, null)$$, '42501', 'owner cannot log_audit in another org');
select tests.expect_error($$update membership.audit_log set action = 'tampered'$$, '42501', 'owner cannot update audit_log');
select tests.expect_error($$delete from membership.audit_log$$, '42501', 'owner cannot delete audit_log');
reset role;

select tests.expect_count($$select count(*) from membership.audit_log
  where action = 'member.updated' and actor_id = tests.id('alumni_owner')
    and target_id = tests.id('m_alumni_other') and after = '{"batch": "2002"}'$$,
  1, 'log_audit set actor_id from auth.uid() and stored before/after');

select set_config('request.jwt.claim.sub', tests.id('alumni_member')::text, false) \g /dev/null
set role authenticated;
select tests.expect_ok($$select membership.log_audit(tests.id('org1'), 'member.profile_updated', 'members',
  tests.id('m_alumni'), null, '{"directory_opt_in": true}')$$, 'member can log_audit on own member row');
select tests.expect_error($$select membership.log_audit(tests.id('org1'), 'member.updated', 'members',
  tests.id('m_alumni_other'), null, null)$$, '42501', 'member cannot log_audit on another member');
select tests.expect_error($$select membership.log_audit(tests.id('org1'), 'organization.updated', 'organizations',
  tests.id('org1'), null, null)$$, '42501', 'member cannot log_audit on org-level targets');
select tests.expect_error($$select membership.log_audit(tests.id('org2'), 'member.profile_updated', 'members',
  tests.id('m_alumni'), null, null)$$, '42501', 'member cannot log_audit own row under another org');
select tests.expect_error($$insert into membership.audit_log (org_id, actor_id, action)
  values (tests.id('org1'), tests.id('alumni_member'), 'forged.action')$$, '42501', 'member cannot insert audit_log directly');
reset role;

select tests.expect_count($$select count(*) from membership.audit_log
  where action = 'member.profile_updated' and actor_id = tests.id('alumni_member')$$,
  1, 'member log_audit row has the member as actor');

set role anon;
select tests.expect_error($$select membership.log_audit(tests.id('org1'), 'anon.action', null, null, null, null)$$,
  '42501', 'anon cannot execute log_audit');
reset role;

select tests.expect_ok($$select membership.log_audit(tests.id('org1'), 'system.job', null, null, null, null)$$,
  'no-user (service/SQL editor) call works') from (select set_config('request.jwt.claim.sub', '', false)) s;
select tests.expect_count($$select count(*) from membership.audit_log where action = 'system.job' and actor_id is null$$,
  1, 'system call has actor_id null');

-- =============================================================================================
\echo '== 3. Invoices: one live invoice per member per period'
-- =============================================================================================
insert into tests.ids
select 'live_invoice', id from membership.invoices
where status in ('open', 'paid') and period_start is not null
order by invoice_no limit 1;

select set_config('request.jwt.claim.sub', tests.id('alumni_treasurer')::text, false) \g /dev/null
set role authenticated;
-- Use an org1 invoice (the treasurer's org).
select tests.expect_error($$insert into membership.invoices
  (org_id, member_id, invoice_no, amount_centavos, due_on, period_start, period_end, status)
  select i.org_id, i.member_id, 'INV-DUP-1', i.amount_centavos, i.due_on, i.period_start, i.period_end, 'open'
  from membership.invoices i
  where i.org_id = tests.id('org1') and i.status in ('open', 'paid') and i.period_start is not null
  order by i.invoice_no limit 1$$, '23505', 'duplicate open invoice for same member+period rejected');
select tests.expect_ok($$insert into membership.invoices
  (org_id, member_id, invoice_no, amount_centavos, due_on, period_start, period_end, status)
  select i.org_id, i.member_id, 'INV-VOID-1', i.amount_centavos, i.due_on, i.period_start, i.period_end, 'void'
  from membership.invoices i
  where i.org_id = tests.id('org1') and i.status in ('open', 'paid') and i.period_start is not null
  order by i.invoice_no limit 1$$, 'void invoice for same member+period still allowed');
select tests.expect_ok($$insert into membership.invoices
  (org_id, member_id, invoice_no, amount_centavos, due_on, period_start, period_end, status)
  select i.org_id, i.member_id, 'INV-NEXT-1', i.amount_centavos, i.due_on + 365, i.period_end, i.period_end + 365, 'open'
  from membership.invoices i
  where i.org_id = tests.id('org1') and i.status in ('open', 'paid') and i.period_start is not null
  order by i.invoice_no limit 1$$, 'next-period invoice for same member allowed');
reset role;

-- =============================================================================================
\echo '== 4. Storage'
-- =============================================================================================
-- org-logos ----------------------------------------------------------------------------------
set role anon;
select tests.expect_count($$select count(*) from storage.objects where bucket_id = 'org-logos'$$, 1, 'anon reads the current org logo');
select tests.expect_count($$select count(*) from storage.objects where bucket_id <> 'org-logos'$$, 0, 'anon reads no private files');
select tests.expect_error($$insert into storage.objects (bucket_id, name)
  values ('org-logos', tests.id('org1') || '/anon.png')$$, '42501', 'anon cannot upload a logo');
reset role;

select set_config('request.jwt.claim.sub', tests.id('alumni_owner')::text, false) \g /dev/null
set role authenticated;
select tests.expect_ok($$insert into storage.objects (bucket_id, name)
  values ('org-logos', tests.id('org1') || '/logo-v2.png')$$, 'org1 owner uploads org1 logo');
select tests.expect_error($$insert into storage.objects (bucket_id, name)
  values ('org-logos', tests.id('org2') || '/logo.png')$$, '42501', 'org1 owner cannot upload org2 logo');
select tests.expect_error($$insert into storage.objects (bucket_id, name)
  values ('org-logos', 'not-a-uuid/logo.png')$$, '42501', 'malformed logo path denied (no cast error)');
select tests.expect_error($$insert into storage.objects (bucket_id, name)
  values ('org-logos', 'logo.png')$$, '42501', 'logo outside an org folder denied');
select tests.expect_rows($$delete from storage.objects where bucket_id = 'org-logos' and name like tests.id('org1') || '/%'$$,
  2, 'org1 owner deletes org1 logos');
reset role;

select set_config('request.jwt.claim.sub', tests.id('alumni_treasurer')::text, false) \g /dev/null
set role authenticated;
select tests.expect_error($$insert into storage.objects (bucket_id, name)
  values ('org-logos', tests.id('org1') || '/logo-t.png')$$, '42501', 'treasurer cannot upload org logo');
reset role;

select set_config('request.jwt.claim.sub', tests.id('cycling_admin')::text, false) \g /dev/null
set role authenticated;
select tests.expect_ok($$insert into storage.objects (bucket_id, name)
  values ('org-logos', tests.id('org2') || '/logo.png')$$, 'org2 admin uploads org2 logo');
reset role;

-- member-photos ------------------------------------------------------------------------------
select set_config('request.jwt.claim.sub', tests.id('alumni_member')::text, false) \g /dev/null
set role authenticated;
select tests.expect_ok($$insert into storage.objects (bucket_id, name)
  values ('member-photos', tests.id('org1') || '/' || tests.id('m_alumni') || '/new.png')$$, 'member uploads own photo');
select tests.expect_count($$select count(*) from storage.objects where bucket_id = 'member-photos'$$, 2, 'member sees only own photos');
select tests.expect_rows($$update storage.objects set metadata = '{"v": 2}'
  where bucket_id = 'member-photos' and name like '%/new.png'$$, 1, 'member updates own photo');
select tests.expect_error($$insert into storage.objects (bucket_id, name)
  values ('member-photos', tests.id('org1') || '/' || tests.id('m_alumni_other') || '/x.png')$$, '42501', 'member cannot upload another member''s photo');
select tests.expect_error($$insert into storage.objects (bucket_id, name)
  values ('member-photos', tests.id('org2') || '/' || tests.id('m_alumni') || '/x.png')$$, '42501', 'member cannot pair own member id with another org folder');
select tests.expect_error($$insert into storage.objects (bucket_id, name)
  values ('member-photos', tests.id('org1') || '/' || tests.id('m_alumni') || '/sub/x.png')$$, '42501', 'extra folder depth denied');
select tests.expect_rows($$delete from storage.objects where bucket_id = 'member-photos' and name like tests.id('org2') || '/%'$$,
  0, 'member cannot delete another org''s photos');
select tests.expect_rows($$delete from storage.objects where bucket_id = 'member-photos' and name like '%/new.png'$$,
  1, 'member deletes own photo');
reset role;

select set_config('request.jwt.claim.sub', tests.id('alumni_treasurer')::text, false) \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from storage.objects where bucket_id = 'member-photos'
  and name like tests.id('org1') || '/%'$$, 1, 'org1 officer reads org1 photos');
select tests.expect_count($$select count(*) from storage.objects where bucket_id = 'member-photos'
  and name like tests.id('org2') || '/%'$$, 0, 'org1 officer cannot read org2 photos');
select tests.expect_error($$insert into storage.objects (bucket_id, name)
  values ('member-photos', tests.id('org1') || '/' || tests.id('m_alumni') || '/by-officer.png')$$, '42501', 'officer cannot write member photos');
reset role;

-- payment-proofs -----------------------------------------------------------------------------
select set_config('request.jwt.claim.sub', tests.id('alumni_member')::text, false) \g /dev/null
set role authenticated;
select tests.expect_ok($$insert into storage.objects (bucket_id, name)
  values ('payment-proofs', tests.id('org1') || '/' || tests.id('m_alumni') || '/gcash.png')$$, 'member uploads own payment proof');
select tests.expect_count($$select count(*) from storage.objects where bucket_id = 'payment-proofs'$$, 2, 'member reads only own proofs');
select tests.expect_error($$insert into storage.objects (bucket_id, name)
  values ('payment-proofs', tests.id('org1') || '/' || tests.id('m_alumni_other') || '/fake.png')$$, '42501', 'member cannot upload proof for another member');
select tests.expect_rows($$update storage.objects set metadata = '{}' where bucket_id = 'payment-proofs'$$, 0, 'member cannot overwrite proofs');
select tests.expect_rows($$delete from storage.objects where bucket_id = 'payment-proofs'$$, 0, 'member cannot delete proofs');
reset role;

select set_config('request.jwt.claim.sub', tests.id('alumni_treasurer')::text, false) \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from storage.objects where bucket_id = 'payment-proofs'$$, 3, 'org1 treasurer reads all org1 proofs only');
select tests.expect_error($$insert into storage.objects (bucket_id, name)
  values ('payment-proofs', tests.id('org1') || '/' || tests.id('m_alumni') || '/officer.png')$$, '42501', 'officer cannot upload proofs');
reset role;

select set_config('request.jwt.claim.sub', tests.id('cycling_owner')::text, false) \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from storage.objects where bucket_id = 'payment-proofs'$$, 1, 'org2 owner reads only org2 proofs');
reset role;

select set_config('request.jwt.claim.sub', tests.id('cycling_member')::text, false) \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from storage.objects where bucket_id = 'payment-proofs'
  and name like tests.id('org1') || '/%'$$, 0, 'org2 member cannot read org1 proofs');
reset role;

-- custom-field-files -------------------------------------------------------------------------
select set_config('request.jwt.claim.sub', tests.id('cycling_member')::text, false) \g /dev/null
set role authenticated;
select tests.expect_ok($$insert into storage.objects (bucket_id, name)
  values ('custom-field-files', tests.id('org2') || '/' || tests.id('m_cycling') || '/id-card.png')$$, 'member uploads own custom-field file');
select tests.expect_count($$select count(*) from storage.objects where bucket_id = 'custom-field-files'$$, 2, 'member reads own custom-field files');
reset role;

select set_config('request.jwt.claim.sub', tests.id('alumni_member')::text, false) \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from storage.objects where bucket_id = 'custom-field-files'$$, 0, 'other-org member reads no custom-field files');
select tests.expect_error($$insert into storage.objects (bucket_id, name)
  values ('custom-field-files', tests.id('org2') || '/' || tests.id('m_cycling') || '/x.pdf')$$, '42501', 'member cannot upload into another member''s folder');
reset role;

select set_config('request.jwt.claim.sub', tests.id('cycling_admin')::text, false) \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from storage.objects where bucket_id = 'custom-field-files'$$, 2, 'org2 admin reads org2 custom-field files');
reset role;

select set_config('request.jwt.claim.sub', tests.id('alumni_owner')::text, false) \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from storage.objects where bucket_id = 'custom-field-files'$$, 0, 'org1 owner cannot read org2 custom-field files');
reset role;

-- platform admin: read-only across orgs ------------------------------------------------------
select set_config('request.jwt.claim.sub', tests.id('platform_admin')::text, false) \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from storage.objects where bucket_id = 'payment-proofs'$$, 4, 'platform admin reads proofs of both orgs');
select tests.expect_error($$insert into storage.objects (bucket_id, name)
  values ('org-logos', tests.id('org1') || '/admin.png')$$, '42501', 'platform admin cannot upload');
select tests.expect_error($$insert into membership.outbox (org_id, to_email, template)
  values (tests.id('org1'), 'x@example.com', 'x')$$, '42501', 'platform admin cannot queue outbox');
reset role;

\echo '== ALL CHECKS PASSED'
rollback;
