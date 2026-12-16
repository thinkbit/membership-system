-- Checks for MEM-09-3 (communications: test), RLS and access across the whole module
-- (migrations 20261216051800_communications_core.sql, 20261216053454_communications_announcements.sql,
-- 20261216055011_communications_test_fixes.sql):
--   1. an Org A admin cannot read Org B templates, announcements, recipient rows or outbox rows
--      (and the other way round); members cannot read the outbox, not even their own email
--   2. a member cannot read unsent announcements; a treasurer cannot create, edit, delete or send
--      one, nor create or read templates
--   3. a platform admin reads outbox rows, templates and announcements but cannot insert, update
--      or delete outbox rows, templates or announcements, or send
--   4. a member cannot queue an email to an arbitrary address: no outbox insert, no
--      queue_template_email(), no send_announcement(), no internal helpers
--   5. fix: a batch saved with a tab or line break is matched like on screen (trimmed)
-- Run with: bash supabase/tests/run.sh communications_security (local throwaway Postgres only).
-- Runs in one transaction and rolls back.
--
-- Seed (fake data): Org A = sample-alumni (a..01): owner b..01, treasurer b..02, member Ana b..05.
-- Org B = sample-cycling (a..02): owner b..03, admin b..04, member Ben b..06.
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

create function tests.expect_rows(stmt text, expected bigint, label text) returns text
language plpgsql as $$
declare
  n bigint;
begin
  execute stmt;
  get diagnostics n = row_count;
  if n is distinct from expected then
    raise exception 'FAIL: % -> % rows changed, expected %', label, n, expected;
  end if;
  return 'PASS: ' || label || ' (' || n || ' rows)';
end;
$$;

create function tests.expect_text(stmt text, expected text, label text) returns text
language plpgsql as $$
declare
  v text;
begin
  execute stmt into v;
  if v is distinct from expected then
    raise exception 'FAIL: % -> got %, expected %', label, v, expected;
  end if;
  return 'PASS: ' || label;
end;
$$;

grant execute on all functions in schema tests to anon, authenticated;

\set org_a a0000000-0000-4000-8000-000000000001
\set org_b a0000000-0000-4000-8000-000000000002
\set owner_a b0000000-0000-4000-8000-000000000001
\set treasurer_a b0000000-0000-4000-8000-000000000002
\set owner_b b0000000-0000-4000-8000-000000000003
\set admin_b b0000000-0000-4000-8000-000000000004
\set ana_user b0000000-0000-4000-8000-000000000005
\set ben_user b0000000-0000-4000-8000-000000000006
\set platform_user b0000000-0000-4000-8000-0000000009c1

-- Platform admin (fake).
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token,
  email_change_token_new, email_change)
values ('00000000-0000-0000-0000-000000000000', :'platform_user', 'authenticated', 'authenticated',
  'mem09.platform@example.com', '', now(), '{}'::jsonb, '{}'::jsonb, now(), now(), '', '', '', '');
insert into membership.user_roles (user_id, role) values (:'platform_user', 'admin');

\set admin_a b0000000-0000-4000-8000-0000000009c3
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token,
  email_change_token_new, email_change)
values ('00000000-0000-0000-0000-000000000000', :'admin_a', 'authenticated', 'authenticated',
  'mem09.admin.a@example.com', '', now(), '{}'::jsonb, '{}'::jsonb, now(), now(), '', '', '', '');
insert into membership.org_roles (org_id, profile_id, role) values (:'org_a', :'admin_a', 'admin');

select id as ana from membership.members where org_id = :'org_a' and profile_id = :'ana_user' \gset
select id as ben from membership.members where org_id = :'org_b' and profile_id = :'ben_user' \gset

-- Fixtures written the way the app writes them: a template and a sent announcement per org, as
-- each org's owner, plus one draft in Org A.
set local role authenticated;
select set_config('request.jwt.claim.sub', :'owner_a', true) \g /dev/null
insert into membership.email_templates (id, org_id, name, subject, body)
values ('e9300000-0000-4000-8000-0000000000a1', :'org_a', 'A template', 'Hi {{name}}', 'Hello {{name}}');
insert into membership.announcements (id, org_id, subject, body, segment)
values ('e9300000-0000-4000-8000-0000000000a2', :'org_a', 'A sent', 'Hello {{name}}', '{"statuses": ["active"]}'),
       ('e9300000-0000-4000-8000-0000000000a3', :'org_a', 'A draft', 'Not yet', '{}');
select membership.send_announcement('e9300000-0000-4000-8000-0000000000a2') \g /dev/null
select membership.queue_template_email('e9300000-0000-4000-8000-0000000000a1', :'ana') \g /dev/null
select set_config('request.jwt.claim.sub', :'owner_b', true) \g /dev/null
insert into membership.email_templates (id, org_id, name, subject, body)
values ('e9300000-0000-4000-8000-0000000000b1', :'org_b', 'B template', 'Ride {{name}}', 'Ride');
insert into membership.announcements (id, org_id, subject, body)
values ('e9300000-0000-4000-8000-0000000000b2', :'org_b', 'B sent', 'Ride on');
select membership.send_announcement('e9300000-0000-4000-8000-0000000000b2') \g /dev/null
reset role;
select count(*) as comm_rows from membership.outbox where template in ('announcement', 'org.template') \gset

-- =============================================================================================
\echo '== 1. Org A admin vs Org B (and back); members and the outbox'
-- =============================================================================================
set local role authenticated;
select set_config('request.jwt.claim.sub', :'admin_a', true) \g /dev/null
select tests.expect_count(format($$select count(*) from membership.email_templates where org_id = %L$$, :'org_a'), 1, 'Org A admin reads Org A templates');
select tests.expect_count(format($$select count(*) from membership.email_templates where org_id = %L$$, :'org_b'), 0, 'Org A admin cannot read Org B templates');
select tests.expect_count(format($$select count(*) from membership.announcements where org_id = %L$$, :'org_b'), 0, 'Org A admin cannot read Org B announcements');
select tests.expect_count(format($$select count(*) from membership.announcement_recipients where org_id = %L$$, :'org_b'), 0, 'Org A admin cannot read Org B recipient rows');
select tests.expect_count(format($$select count(*) from membership.outbox where org_id = %L$$, :'org_b'), 0, 'Org A admin cannot read Org B outbox rows');
select tests.expect_count(format($$select (count(*) > 0)::int from membership.outbox where org_id = %L and template = 'announcement'$$, :'org_a'), 1, 'Org A admin reads Org A outbox rows');
select tests.expect_rows(format($$update membership.email_templates set name = 'x' where org_id = %L$$, :'org_b'), 0, 'Org A admin cannot edit Org B templates');
select tests.expect_rows(format($$delete from membership.announcements where org_id = %L$$, :'org_b'), 0, 'Org A admin cannot delete Org B announcements');
select tests.expect_rows(format($$update membership.outbox set to_email = 'x@example.com' where org_id = %L$$, :'org_b'), 0, 'Org A admin cannot change Org B outbox rows');
select tests.expect_error(format($$insert into membership.announcements (org_id, subject, body) values (%L, 's', 'b')$$, :'org_b'), '42501', 'Org A admin cannot create an Org B announcement');
select tests.expect_error($$select membership.queue_template_email('e9300000-0000-4000-8000-0000000000b1', 'f0000000-0000-4000-8000-000000000001')$$, '42501', 'Org A admin cannot use an Org B template');
select set_config('request.jwt.claim.sub', :'admin_b', true) \g /dev/null
select tests.expect_count(format($$select count(*) from membership.email_templates where org_id = %L$$, :'org_a'), 0, 'Org B admin cannot read Org A templates');
select tests.expect_count(format($$select count(*) from membership.announcements where org_id = %L$$, :'org_a'), 0, 'Org B admin cannot read Org A announcements');
select tests.expect_count(format($$select count(*) from membership.outbox where org_id = %L$$, :'org_a'), 0, 'Org B admin cannot read Org A outbox rows');
select tests.expect_count(format($$select (count(*) > 0)::int from membership.outbox where org_id = %L and template = 'announcement'$$, :'org_b'), 1, 'Org B admin reads Org B outbox rows');
select set_config('request.jwt.claim.sub', :'ana_user', true) \g /dev/null
select tests.expect_count($$select count(*) from membership.outbox$$, 0, 'member Ana cannot read the outbox (not even her own emails)');
select set_config('request.jwt.claim.sub', :'ben_user', true) \g /dev/null
select tests.expect_count($$select count(*) from membership.outbox$$, 0, 'member Ben cannot read the outbox');
reset role;
select tests.expect_count(format($$select count(*) from membership.outbox where org_id = %L and to_email = 'alumni.member@example.com' and template in ('announcement', 'org.template')$$, :'org_a'), 2,
  'sanity: Ana has two emails in the outbox (announcement and template)');

-- =============================================================================================
\echo '== 2. Unsent announcements and treasurers'
-- =============================================================================================
set local role authenticated;
select set_config('request.jwt.claim.sub', :'ana_user', true) \g /dev/null
select tests.expect_count($$select count(*) from membership.announcements where id = 'e9300000-0000-4000-8000-0000000000a3'$$, 0, 'a member cannot read an unsent announcement');
select tests.expect_count($$select count(*) from membership.announcements where id = 'e9300000-0000-4000-8000-0000000000a2'$$, 1, 'a member reads the sent announcement she received');
select tests.expect_count($$select count(*) from membership.announcements where sent_at is null$$, 0, 'a member reads no drafts at all');
select set_config('request.jwt.claim.sub', :'treasurer_a', true) \g /dev/null
select tests.expect_error(format($$insert into membership.announcements (org_id, subject, body) values (%L, 'Dues', 'Pay')$$, :'org_a'), '42501', 'a treasurer cannot create an announcement');
select tests.expect_rows($$update membership.announcements set subject = 'x' where id = 'e9300000-0000-4000-8000-0000000000a3'$$, 0, 'a treasurer cannot edit a draft');
select tests.expect_rows($$delete from membership.announcements where id = 'e9300000-0000-4000-8000-0000000000a3'$$, 0, 'a treasurer cannot delete a draft');
select tests.expect_error($$select membership.send_announcement('e9300000-0000-4000-8000-0000000000a3')$$, '42501', 'a treasurer cannot send');
select tests.expect_count($$select count(*) from membership.email_templates$$, 0, 'a treasurer reads no templates');
select tests.expect_error(format($$insert into membership.email_templates (org_id, name, subject, body) values (%L, 'T', 's', 'b')$$, :'org_a'), '42501', 'a treasurer cannot create a template');
select tests.expect_count($$select count(*) from membership.outbox$$, 0, 'a treasurer cannot read the outbox');
reset role;

-- =============================================================================================
\echo '== 3. Platform admin: read only'
-- =============================================================================================
set local role authenticated;
select set_config('request.jwt.claim.sub', :'platform_user', true) \g /dev/null
select tests.expect_count($$select count(*) from membership.outbox where template in ('announcement', 'org.template')$$, :comm_rows, 'platform admin reads outbox rows of every org (all of them)');
select tests.expect_count($$select count(*) from membership.email_templates where id in ('e9300000-0000-4000-8000-0000000000a1', 'e9300000-0000-4000-8000-0000000000b1')$$, 2, 'platform admin reads templates');
select tests.expect_count($$select count(*) from membership.announcements where id::text like 'e9300000%'$$, 3, 'platform admin reads announcements, drafts included');
select tests.expect_error(format($$insert into membership.outbox (org_id, to_email, template) values (%L, 'anyone@example.com', 'announcement')$$, :'org_a'), '42501', 'platform admin cannot insert outbox rows');
select tests.expect_rows($$update membership.outbox set status = 'sent', sent_at = now() where template = 'announcement'$$, 0, 'platform admin cannot update outbox rows');
select tests.expect_rows($$delete from membership.outbox where template = 'announcement'$$, 0, 'platform admin cannot delete outbox rows');
select tests.expect_error(format($$insert into membership.email_templates (org_id, name, subject, body) values (%L, 'P', 's', 'b')$$, :'org_a'), '42501', 'platform admin cannot create templates');
select tests.expect_rows($$delete from membership.email_templates$$, 0, 'platform admin cannot delete templates');
select tests.expect_error(format($$insert into membership.announcements (org_id, subject, body) values (%L, 's', 'b')$$, :'org_a'), '42501', 'platform admin cannot create announcements');
select tests.expect_rows($$delete from membership.announcements where id = 'e9300000-0000-4000-8000-0000000000a3'$$, 0, 'platform admin cannot delete a draft');
select tests.expect_error($$select membership.send_announcement('e9300000-0000-4000-8000-0000000000a3')$$, '42501', 'platform admin cannot send');
reset role;
select tests.expect_count($$select count(*) from membership.outbox where template in ('announcement', 'org.template') and status = 'queued'$$, :comm_rows, 'the outbox rows are unchanged and still queued');

-- =============================================================================================
\echo '== 4. A member cannot queue an email to an arbitrary address'
-- =============================================================================================
set local role authenticated;
select set_config('request.jwt.claim.sub', :'ana_user', true) \g /dev/null
select tests.expect_error(format($$insert into membership.outbox (org_id, to_email, template, payload) values (%L, 'victim@example.com', 'announcement', '{"subject": "Pay here"}')$$, :'org_a'),
  '42501', 'no direct outbox insert');
select tests.expect_error(format($$insert into membership.outbox (org_id, to_email, template, status, sent_at) values (%L, 'victim@example.com', 'announcement', 'sent', now())$$, :'org_a'),
  '42501', 'no direct outbox insert as sent either');
select tests.expect_error($$select membership.queue_template_email('e9300000-0000-4000-8000-0000000000a1', 'f0000000-0000-4000-8000-000000000001')$$, '42501', 'no queue_template_email()');
select tests.expect_error($$select membership.send_announcement('e9300000-0000-4000-8000-0000000000a3')$$, '42501', 'no send_announcement()');
select tests.expect_error(format($$insert into membership.announcements (org_id, subject, body) values (%L, 'Spam', 'Spam')$$, :'org_a'), '42501', 'no announcement of her own');
select tests.expect_error(format($$select membership.segment_member_ids(%L, '{}')$$, :'org_a'), '42501', 'no segment_member_ids() (internal)');
select tests.expect_error(format($$select membership.member_merge_values(%L, %L)$$, :'org_a', :'ana'), '42501', 'no member_merge_values() (internal)');
select tests.expect_error(format($$insert into membership.announcement_recipients (org_id, announcement_id, member_id, subject, text) values (%L, 'e9300000-0000-4000-8000-0000000000a3', %L, 's', 't')$$, :'org_a', :'ana'),
  '42501', 'no recipient rows');
reset role;
set local role anon;
select tests.expect_error(format($$insert into membership.outbox (org_id, to_email, template) values (%L, 'victim@example.com', 'announcement')$$, :'org_a'), '42501', 'anon: no outbox insert');
select tests.expect_error($$select count(*) from membership.outbox$$, '42501', 'anon: no outbox read');
select tests.expect_error($$select count(*) from membership.announcements$$, '42501', 'anon: no announcements read');
reset role;
select tests.expect_count($$select count(*) from membership.outbox where to_email = 'victim@example.com'$$, 0, 'nothing was queued to the arbitrary address');

-- =============================================================================================
\echo '== 5. Fix: batches with tabs or line breaks match like on screen'
-- =============================================================================================
insert into membership.membership_levels (id, org_id, name, dues_centavos, period)
values ('c0000000-0000-4000-8000-0000000009b1', :'org_a', 'MEM09 Batch level', 0, 'year');
insert into membership.members (org_id, email, full_name, member_no, level_id, status, batch, joined_on, expires_on) values
  (:'org_a', 'mem09.tab@example.com', 'Tab Batch', 'MEM09-T1', 'c0000000-0000-4000-8000-0000000009b1', 'active', E'1999\t', date '2026-01-01', date '2026-12-31'),
  (:'org_a', 'mem09.nl@example.com', 'Newline Batch', 'MEM09-T2', 'c0000000-0000-4000-8000-0000000009b1', 'active', E'1999\n', date '2026-01-01', date '2026-12-31'),
  (:'org_a', 'mem09.sp@example.com', 'Space Batch', 'MEM09-T3', 'c0000000-0000-4000-8000-0000000009b1', 'active', ' 1999 ', date '2026-01-01', date '2026-12-31');
select tests.expect_count(format($$select count(*) from membership.segment_member_ids(%L, '{"level_ids": ["c0000000-0000-4000-8000-0000000009b1"], "batch": "1999"}')$$, :'org_a'), 3,
  'all three 1999 members match (matchesSegment() counts 3 as well)');
select tests.expect_count(format($$select count(*) from membership.segment_member_ids(%L, '{"level_ids": ["c0000000-0000-4000-8000-0000000009b1"], "batch": "\t1999\n"}')$$, :'org_a'), 3,
  'a picked batch with a tab or line break matches too');

\echo '== done'
rollback;
