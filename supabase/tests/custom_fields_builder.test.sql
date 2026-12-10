-- Checks for MEM-04-5 (join & applications: Stretch): the custom fields builder rules and private
-- file answers on the public join form (migration 20261210174912).
--   * government ID labels (TIN, SSS number, Passport no., PhilHealth ID, ...) are refused in any
--     case, with extra spaces or punctuation; ordinary labels pass
--   * a choice field needs at least one option and options must be distinct texts; other types
--     keep none; at most 2 file fields per org; a file field keeps its type; a field stays in its org
--   * only owners/admins add fields and reorder them (set_custom_field_order)
--   * a public submission always gets created_at = now(), and a file answer must be the
--     server-built path <org_id>/applications/<application_id>/<field_id>.<ext>
--   * a visitor may upload exactly the file paths their application declares, for 15 minutes,
--     and never overwrite them; only the org's owners and admins can read applicant files
-- Run with: bash supabase/tests/run.sh custom_fields_builder (local throwaway Postgres only).
-- Runs in one transaction and rolls back.
--
-- Org A = sample-alumni (a..01, review level c..13, file field d..13 "Diploma copy"),
-- Org B = sample-cycling (a..02, level c..21, no file field).
-- Seed actors: Org A owner b..01, treasurer b..02, member b..05; Org B admin b..04.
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

grant execute on all functions in schema tests to anon, authenticated;

-- Platform admin for the read checks.
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change)
values ('00000000-0000-0000-0000-000000000000', 'b0000000-0000-4000-8000-000000000009', 'authenticated',
  'authenticated', 'platform.support@example.com', '', now(), '{}'::jsonb, '{}'::jsonb, now(), now(), '', '', '', '');
insert into membership.user_roles (user_id, role) values ('b0000000-0000-4000-8000-000000000009', 'admin');

\echo '== 1. Government ID blocklist (same samples as src/lib/domain/custom-field.test.ts)'
select tests.expect_count($$select count(*) from unnest(array[
    'TIN', 'SSS number', 'Passport no.', 'PhilHealth ID',
    'tin', 'Tin Number', 'sSs NuMbEr', 'PASSPORT NO.', 'philhealth id', 'pHiLhEaLtH Id',
    '  TIN  ', 'SSS     number', E'  Passport \t no. ', 'Phil   Health   ID',
    'T.I.N.', 'T-I-N', 'TIN#', 'TIN:', '(TIN)', 'Tax Identification No. (TIN)', 'S.S.S. No.', 'SSS/GSIS',
    'Passport #', 'Passport-No.', 'Phil-Health ID', 'PhilHealth_ID', 'Pag-IBIG MID No.', 'Pag IBIG', 'PagIBIG',
    'GSIS BP number', 'HDMF number', 'UMID', 'Unified Multi-Purpose ID', 'PhilSys Card Number', 'National ID',
    'ePhilID', 'PhilID', 'Philippine Identification', 'Driver''s license', 'Drivers License No.',
    'Driving licence', 'LTO license', 'PRC license number', 'PRC ID', 'Postal ID', 'Voter''s ID',
    'Voter certificate', 'COMELEC registration', 'Senior citizen ID', 'OSCA ID', 'PWD ID', 'NBI clearance',
    'Police clearance', 'Social Security Number', 'SSN', 'Taxpayer identification', 'Tax ID',
    'Government-issued ID', 'Gov''t ID', 'Gov’t ID', 'Valid ID', 'Pasaporte', 'Lisensya', 'Pass port',
    'P A S S P O R T', 'Phil Sys'
  ]) as t(label) where not membership.is_government_id_label(label)$$, 0,
  'every government ID label is blocked (mixed case, extra spaces, punctuation)');
select tests.expect_count($$select count(*) from unnest(array[
    'Course / Degree', 'Shirt size', 'Diploma copy', 'Bike type', 'Emergency contact name', 'Waiver signed on',
    'Martin', 'Meeting preference', 'Destination', 'Continuing education units', 'Latin honors',
    'Student ID number', 'Company ID', 'Employee number', 'Health condition we should know about',
    'National team experience', 'Valid until', 'Passion project', 'Session preference', 'Assistance needed',
    'Postal code', 'Province', '', '   '
  ]) as t(label) where membership.is_government_id_label(label)$$, 0,
  'ordinary labels are not blocked');
select tests.expect_count($$select count(*) from (values
    ('T.I.N.', 'tin'), ('S S S number', 'sss number'), ('Driver''s License', 'drivers license'),
    ('  Passport   No.  ', 'passport no'), ('Número de pasaporte', 'numero de pasaporte')
  ) as t(label, key) where membership.custom_field_label_key(label) is distinct from key$$, 0,
  'label key matches labelMatchKey() in the app');

\echo '== 2. Builder rules (Org A owner)'
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
select tests.expect_ok($$insert into membership.custom_fields (id, org_id, label, field_type, required, sort_order)
  values ('d5000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'Year graduated', 'text', true, 4)$$,
  'owner adds a text field');
select tests.expect_ok($$insert into membership.custom_fields (id, org_id, label, field_type, options, sort_order)
  values ('d5000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'Chapter', 'choice', '["Manila", "Cebu"]', 5)$$,
  'owner adds a choice field with options');
select tests.expect_ok($$insert into membership.custom_fields (id, org_id, label, field_type, sort_order)
  values ('d5000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 'Graduation date', 'date', 6)$$,
  'owner adds a date field');
select tests.expect_error($$insert into membership.custom_fields (org_id, label, field_type)
  values ('a0000000-0000-4000-8000-000000000001', 'TIN', 'text')$$, 'CF001', 'label TIN is refused');
select tests.expect_error($$insert into membership.custom_fields (org_id, label, field_type)
  values ('a0000000-0000-4000-8000-000000000001', '  sss   NUMBER ', 'text')$$, 'CF001', 'label SSS number is refused');
select tests.expect_error($$insert into membership.custom_fields (org_id, label, field_type)
  values ('a0000000-0000-4000-8000-000000000001', 'Passport no.', 'file')$$, 'CF001', 'label Passport no. is refused');
select tests.expect_error($$insert into membership.custom_fields (org_id, label, field_type, options)
  values ('a0000000-0000-4000-8000-000000000001', 'PhilHealth ID', 'choice', '["Yes"]')$$, 'CF001',
  'label PhilHealth ID is refused');
select tests.expect_error($$update membership.custom_fields set label = 'T.I.N.'
  where id = 'd5000000-0000-4000-8000-000000000001'$$, 'CF001', 'renaming a field to T.I.N. is refused');
select tests.expect_error($$insert into membership.custom_fields (org_id, label, field_type, options)
  values ('a0000000-0000-4000-8000-000000000001', 'Size', 'choice', '[]')$$, '23514',
  'a choice field without options is refused');
select tests.expect_error($$update membership.custom_fields set options = '[]'
  where id = 'd5000000-0000-4000-8000-000000000002'$$, '23514', 'removing the last option is refused');
select tests.expect_error($$insert into membership.custom_fields (org_id, label, field_type, options)
  values ('a0000000-0000-4000-8000-000000000001', 'Size', 'choice', '["Small", " small "]')$$, 'CF002',
  'duplicate options are refused');
select tests.expect_error($$insert into membership.custom_fields (org_id, label, field_type, options)
  values ('a0000000-0000-4000-8000-000000000001', 'Size', 'choice', '["Small", 3]')$$, 'CF002',
  'a non-text option is refused');
select tests.expect_error($$insert into membership.custom_fields (org_id, label, field_type, options)
  values ('a0000000-0000-4000-8000-000000000001', 'Size', 'choice', '["  "]')$$, 'CF002',
  'a blank option is refused');
select tests.expect_error($$insert into membership.custom_fields (org_id, label, field_type, options)
  values ('a0000000-0000-4000-8000-000000000001', 'Size', 'choice',
          (select jsonb_agg('Option ' || n) from generate_series(1, 51) as n))$$, 'CF002',
  'more than 50 options are refused');
select tests.expect_error($$insert into membership.custom_fields (org_id, label, field_type, options)
  values ('a0000000-0000-4000-8000-000000000001', 'Notes', 'text', '["x"]')$$, 'CF002',
  'a text field with options is refused');
select tests.expect_ok($$insert into membership.custom_fields (id, org_id, label, field_type, sort_order)
  values ('d5000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001', 'Photo', 'file', 7)$$,
  'a second file field is allowed');
select tests.expect_error($$insert into membership.custom_fields (org_id, label, field_type)
  values ('a0000000-0000-4000-8000-000000000001', 'Certificate', 'file')$$, 'CF003', 'a third file field is refused');
select tests.expect_error($$update membership.custom_fields set field_type = 'text'
  where id = 'd0000000-0000-4000-8000-000000000013'$$, 'CF004', 'a file field cannot change type');
select tests.expect_error($$update membership.custom_fields set field_type = 'file'
  where id = 'd5000000-0000-4000-8000-000000000001'$$, 'CF004', 'a text field cannot become a file field');
select tests.expect_ok($$update membership.custom_fields set field_type = 'choice', options = '["2020", "2021"]'
  where id = 'd5000000-0000-4000-8000-000000000001'$$, 'a text field can become a choice field');
select tests.expect_ok($$update membership.custom_fields set required = true, label = 'Year graduated (batch)'
  where id = 'd5000000-0000-4000-8000-000000000001'$$, 'owner edits the label and required flag');

\echo '== 3. Who may change fields'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
select tests.expect_error($$insert into membership.custom_fields (org_id, label, field_type)
  values ('a0000000-0000-4000-8000-000000000001', 'Hobby', 'text')$$, '42501', 'the treasurer cannot add a field');
select tests.expect_error($$select membership.set_custom_field_order('a0000000-0000-4000-8000-000000000001',
  array(select id from membership.custom_fields where org_id = 'a0000000-0000-4000-8000-000000000001'))$$, '42501',
  'the treasurer cannot reorder fields');
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000004', false) \g /dev/null
select tests.expect_count($$with d as (delete from membership.custom_fields
  where id = 'd5000000-0000-4000-8000-000000000003' returning 1) select count(*) from d$$, 0,
  'another org''s admin cannot delete the field');
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
select tests.expect_ok($$select membership.set_custom_field_order('a0000000-0000-4000-8000-000000000001',
  array['d5000000-0000-4000-8000-000000000004', 'd0000000-0000-4000-8000-000000000011',
        'd0000000-0000-4000-8000-000000000012', 'd0000000-0000-4000-8000-000000000013',
        'd5000000-0000-4000-8000-000000000001', 'd5000000-0000-4000-8000-000000000002',
        'd5000000-0000-4000-8000-000000000003']::uuid[])$$, 'owner reorders the fields');
select tests.expect_count($$select sort_order from membership.custom_fields where id = 'd5000000-0000-4000-8000-000000000004'$$,
  1, 'the moved field is first');
select tests.expect_error($$select membership.set_custom_field_order('a0000000-0000-4000-8000-000000000001',
  array['d5000000-0000-4000-8000-000000000004']::uuid[])$$, '22023', 'a partial order is refused');
select tests.expect_error($$select membership.set_custom_field_order('a0000000-0000-4000-8000-000000000001',
  array['d5000000-0000-4000-8000-000000000004', 'd0000000-0000-4000-8000-000000000011',
        'd0000000-0000-4000-8000-000000000012', 'd0000000-0000-4000-8000-000000000013',
        'd5000000-0000-4000-8000-000000000001', 'd5000000-0000-4000-8000-000000000002',
        'd0000000-0000-4000-8000-000000000021']::uuid[])$$, '22023', 'another org''s field in the order is refused');
select tests.expect_ok($$delete from membership.custom_fields where id = 'd5000000-0000-4000-8000-000000000003'$$,
  'owner deletes a field');
reset role;
select tests.expect_error($$update membership.custom_fields set org_id = 'a0000000-0000-4000-8000-000000000002'
  where id = 'd5000000-0000-4000-8000-000000000002'$$, '42501', 'a field cannot move to another org, even for the superuser');

\echo '== 4. File answers on public submissions'
select set_config('request.jwt.claim.sub', '', false) \g /dev/null
set role anon;
select tests.expect_ok($$insert into membership.applications
  (id, org_id, applicant_name, applicant_email, level_id, answers, consent_at, privacy_notice_version, created_at)
  values ('e5000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'Faye Uploader',
          'faye.uploader@example.com', 'c0000000-0000-4000-8000-000000000013',
          jsonb_build_object(
            'd0000000-0000-4000-8000-000000000011', 'BS Biology',
            'd0000000-0000-4000-8000-000000000013',
            'a0000000-0000-4000-8000-000000000001/applications/e5000000-0000-4000-8000-000000000001/d0000000-0000-4000-8000-000000000013.pdf'),
          now(), '2026-12-v2', '2000-01-01T00:00:00Z')$$,
  'a visitor applies with a file answer naming the application''s own path');
select tests.expect_error($$insert into membership.applications
  (id, org_id, applicant_name, applicant_email, level_id, answers, consent_at, privacy_notice_version)
  values ('e5000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'Gus Pointer',
          'gus.pointer@example.com', 'c0000000-0000-4000-8000-000000000013',
          jsonb_build_object('d0000000-0000-4000-8000-000000000013',
            'a0000000-0000-4000-8000-000000000001/applications/e5000000-0000-4000-8000-000000000001/d0000000-0000-4000-8000-000000000013.pdf'),
          now(), '2026-12-v2')$$, 'AP006', 'a file answer naming another application''s file is refused');
select tests.expect_error($$insert into membership.applications
  (id, org_id, applicant_name, applicant_email, level_id, answers, consent_at, privacy_notice_version)
  values ('e5000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 'Gus Pointer',
          'gus.pointer@example.com', 'c0000000-0000-4000-8000-000000000013',
          jsonb_build_object('d0000000-0000-4000-8000-000000000013',
            'a0000000-0000-4000-8000-000000000001/applications/e5000000-0000-4000-8000-000000000003/d0000000-0000-4000-8000-000000000013.html'),
          now(), '2026-12-v2')$$, 'AP006', 'a file answer with another extension is refused');
select tests.expect_error($$insert into membership.applications
  (id, org_id, applicant_name, applicant_email, level_id, answers, consent_at, privacy_notice_version)
  values ('e5000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001', 'Gus Pointer',
          'gus.pointer@example.com', 'c0000000-0000-4000-8000-000000000013',
          jsonb_build_object('d0000000-0000-4000-8000-000000000013',
            'a0000000-0000-4000-8000-000000000001/e0000000-0000-4000-8000-000000000001/proof.pdf'),
          now(), '2026-12-v2')$$, 'AP006', 'a file answer naming a member file is refused');
select tests.expect_error($$insert into membership.applications
  (id, org_id, applicant_name, applicant_email, level_id, answers, consent_at, privacy_notice_version)
  values ('e5000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001', 'Gus Pointer',
          'gus.pointer@example.com', 'c0000000-0000-4000-8000-000000000013',
          '{"d0000000-0000-4000-8000-000000000013": {"path": "x"}}', now(), '2026-12-v2')$$, 'AP006',
  'a file answer that is not text is refused');
reset role;
select tests.expect_count($$select count(*) from membership.applications
  where id = 'e5000000-0000-4000-8000-000000000001' and created_at > now() - interval '1 minute'$$, 1,
  'the database sets created_at; a back-dated value is ignored');

\echo '== 5. Uploading applicant files'
set role anon;
select tests.expect_ok($$insert into storage.objects (bucket_id, name) values ('custom-field-files',
  'a0000000-0000-4000-8000-000000000001/applications/e5000000-0000-4000-8000-000000000001/d0000000-0000-4000-8000-000000000013.pdf')$$,
  'the visitor uploads the declared file');
select tests.expect_error($$insert into storage.objects (bucket_id, name) values ('custom-field-files',
  'a0000000-0000-4000-8000-000000000001/applications/e5000000-0000-4000-8000-000000000001/d0000000-0000-4000-8000-000000000013.pdf')$$,
  '23505', 'the same file cannot be uploaded twice');
select tests.expect_count($$with u as (update storage.objects set metadata = '{"x": 1}'
  where bucket_id = 'custom-field-files' returning 1) select count(*) from u$$, 0, 'the visitor cannot replace the file');
select tests.expect_count($$with d as (delete from storage.objects
  where bucket_id = 'custom-field-files' returning 1) select count(*) from d$$, 0, 'the visitor cannot delete the file');
select tests.expect_error($$insert into storage.objects (bucket_id, name) values ('custom-field-files',
  'a0000000-0000-4000-8000-000000000001/applications/e5000000-0000-4000-8000-000000000001/d0000000-0000-4000-8000-000000000013.png')$$,
  '42501', 'a path the application does not declare is refused');
select tests.expect_error($$insert into storage.objects (bucket_id, name) values ('custom-field-files',
  'a0000000-0000-4000-8000-000000000001/applications/e5000000-0000-4000-8000-000000000001/d0000000-0000-4000-8000-000000000011.pdf')$$,
  '42501', 'a path for a text field is refused');
select tests.expect_error($$insert into storage.objects (bucket_id, name) values ('custom-field-files',
  'a0000000-0000-4000-8000-000000000002/applications/e5000000-0000-4000-8000-000000000001/d0000000-0000-4000-8000-000000000013.pdf')$$,
  '42501', 'the same file under another org is refused');
select tests.expect_error($$insert into storage.objects (bucket_id, name) values ('custom-field-files',
  'a0000000-0000-4000-8000-000000000001/e0000000-0000-4000-8000-000000000001/x.pdf')$$,
  '42501', 'a visitor cannot upload to a member folder');
select tests.expect_error($$insert into storage.objects (bucket_id, name) values ('payment-proofs',
  'a0000000-0000-4000-8000-000000000001/applications/e5000000-0000-4000-8000-000000000001/d0000000-0000-4000-8000-000000000013.pdf')$$,
  '42501', 'the declared path does not open another bucket');
reset role;
-- A second application whose 15-minute window has passed.
insert into membership.applications (id, org_id, applicant_name, applicant_email, level_id, answers, consent_at,
  privacy_notice_version, created_at)
values ('e5000000-0000-4000-8000-000000000006', 'a0000000-0000-4000-8000-000000000001', 'Late Uploader',
  'late.uploader@example.com', 'c0000000-0000-4000-8000-000000000013',
  jsonb_build_object('d0000000-0000-4000-8000-000000000013',
    'a0000000-0000-4000-8000-000000000001/applications/e5000000-0000-4000-8000-000000000006/d0000000-0000-4000-8000-000000000013.jpg'),
  now(), '2026-12-v2', now() - interval '16 minutes');
set role anon;
select tests.expect_error($$insert into storage.objects (bucket_id, name) values ('custom-field-files',
  'a0000000-0000-4000-8000-000000000001/applications/e5000000-0000-4000-8000-000000000006/d0000000-0000-4000-8000-000000000013.jpg')$$,
  '42501', 'after 15 minutes the declared file can no longer be uploaded');
reset role;

\echo '== 6. Reading applicant files'
-- Also a member file in the same bucket, to show the two path kinds stay apart.
insert into storage.objects (bucket_id, name) values ('custom-field-files',
  'a0000000-0000-4000-8000-000000000001/' || (select id from membership.members
    where profile_id = 'b0000000-0000-4000-8000-000000000005' and org_id = 'a0000000-0000-4000-8000-000000000001') || '/cv.pdf');
set role anon;
select tests.expect_count($$select count(*) from storage.objects where bucket_id = 'custom-field-files'$$, 0,
  'a visitor cannot read any file, not even their own upload');
set role authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
select tests.expect_count($$select count(*) from storage.objects where bucket_id = 'custom-field-files'
  and name like '%/applications/%'$$, 1, 'the org owner reads the applicant file');
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
select tests.expect_count($$select count(*) from storage.objects where bucket_id = 'custom-field-files'
  and name like '%/applications/%'$$, 0, 'the treasurer cannot read applicant files');
select tests.expect_count($$select count(*) from storage.objects where bucket_id = 'custom-field-files'$$, 1,
  'the treasurer still reads member files (existing rule)');
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000005', false) \g /dev/null
select tests.expect_count($$select count(*) from storage.objects where bucket_id = 'custom-field-files'
  and name like '%/applications/%'$$, 0, 'a member cannot read applicant files');
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000004', false) \g /dev/null
select tests.expect_count($$select count(*) from storage.objects where bucket_id = 'custom-field-files'$$, 0,
  'another org''s admin cannot read them');
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000009', false) \g /dev/null
select tests.expect_count($$select count(*) from storage.objects where bucket_id = 'custom-field-files'
  and name like '%/applications/%'$$, 0, 'a platform admin cannot read applicant files');
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
select tests.expect_error($$insert into storage.objects (bucket_id, name) values ('custom-field-files',
  'a0000000-0000-4000-8000-000000000001/applications/e5000000-0000-4000-8000-000000000001/d0000000-0000-4000-8000-000000000013.webp')$$,
  '42501', 'even the owner cannot add files to an application');
reset role;

rollback;
