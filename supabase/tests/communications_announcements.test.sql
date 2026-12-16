-- Checks for MEM-09-2 (communications: announcements), migration
-- 20261216053454_communications_announcements.sql:
--   * membership.segment_member_ids() picks members by level, status and batch like
--     matchesSegment() in src/lib/domain/announcement.ts (same fixtures as the unit tests)
--   * send_announcement(): one queued outbox row and one recipient row per member in the segment,
--     rendered per member, sent_at / recipient_count / sent_by recorded, audit row; a second send
--     is refused (55000) and writes nothing; 0 recipients refused (22023) and the draft stays a
--     draft; a level of another org refused (22023); only owners/admins of the org may send
--   * a sent announcement cannot be edited or deleted, sent_at cannot be set by a client
--   * members see only sent announcements they received, never drafts; recipient rows are private
-- Run with: bash supabase/tests/run.sh communications_announcements (local throwaway Postgres only).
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

select id as ana from membership.members where org_id = :'org_a' and profile_id = :'ana_user' \gset
select id as ben from membership.members where org_id = :'org_b' and profile_id = :'ben_user' \gset

-- A fresh org-A segment fixture: levels Gold and Silver (new), and the members of the unit test.
\set gold c0000000-0000-4000-8000-0000000009a1
\set silver c0000000-0000-4000-8000-0000000009a2
insert into membership.membership_levels (id, org_id, name, dues_centavos, period) values
  (:'gold', :'org_a', 'MEM09 Gold', 150000, 'year'),
  (:'silver', :'org_a', 'MEM09 Silver', 50000, 'year');
insert into membership.members (org_id, email, full_name, member_no, level_id, status, batch, joined_on, expires_on) values
  (:'org_a', 'mem09.s1@example.com', 'Seg One',   'MEM09-1', :'gold',   'active',   '2010',    date '2026-01-01', date '2026-12-31'),
  (:'org_a', 'mem09.s2@example.com', 'Seg Two',   'MEM09-2', :'gold',   'active',   ' 2010 ',  date '2026-01-01', date '2026-12-31'),
  (:'org_a', 'mem09.s3@example.com', 'Seg Three', 'MEM09-3', :'gold',   'active',   '2011',    date '2026-01-01', date '2026-12-31'),
  (:'org_a', 'mem09.s4@example.com', 'Seg Four',  'MEM09-4', :'gold',   'active',   null,      date '2026-01-01', date '2026-12-31'),
  (:'org_a', 'mem09.s5@example.com', 'Seg Five',  'MEM09-5', :'silver', 'active',   '2010',    date '2026-01-01', date '2026-12-31'),
  (:'org_a', 'mem09.s6@example.com', 'Seg Six',   'MEM09-6', :'silver', 'active',   'Batch A', date '2026-01-01', date '2026-12-31'),
  (:'org_a', 'mem09.s7@example.com', 'Seg Seven', null,      :'gold',   'rejected', '2010',    null, null);
-- Unit-test statuses for Four (grace), Five (lapsed) and one archived Gold 2010 member.
update membership.members set status = 'grace' where email = 'mem09.s4@example.com';
update membership.members set status = 'grace' where email = 'mem09.s5@example.com';
update membership.members set status = 'lapsed' where email = 'mem09.s5@example.com';
insert into membership.members (org_id, email, full_name, member_no, level_id, status, batch, joined_on, expires_on)
values (:'org_a', 'mem09.s8@example.com', 'Seg Eight', 'MEM09-8', :'gold', 'active', '2010', date '2026-01-01', date '2026-12-31');
update membership.members set status = 'archived' where email = 'mem09.s8@example.com';

create temp table seg_members as select id from membership.members where level_id in (:'gold', :'silver');
create function tests.seg_count(segment jsonb) returns bigint language sql as $$
  select count(*) from membership.segment_member_ids('a0000000-0000-4000-8000-000000000001', segment) s
  where s in (select id from seg_members);
$$;

-- =============================================================================================
\echo '== 1. Segment filter (same cases as src/lib/domain/announcement.test.ts)'
-- =============================================================================================
select tests.expect_count($$select tests.seg_count('{}')$$, 6, 'empty segment: every current member (not rejected or archived)');
select tests.expect_count(format($$select tests.seg_count('{"level_ids": [%s]}')$$, '"' || :'gold' || '"'), 4, 'level Gold');
select tests.expect_count(format($$select tests.seg_count('{"level_ids": [%s, %s]}')$$, '"' || :'gold' || '"', '"' || :'silver' || '"'), 6, 'levels Gold and Silver');
select tests.expect_count($$select tests.seg_count('{"statuses": ["active"]}')$$, 4, 'status active');
select tests.expect_count($$select tests.seg_count('{"statuses": ["grace", "lapsed"]}')$$, 2, 'statuses grace and lapsed');
select tests.expect_count($$select tests.seg_count('{"batch": "2010"}')$$, 3, 'batch 2010 (trimmed)');
select tests.expect_count($$select tests.seg_count('{"batch": " batch a "}')$$, 1, 'batch is case-insensitive');
select tests.expect_count($$select tests.seg_count('{"batch": "   "}')$$, 6, 'a blank batch is no filter');
select tests.expect_count(format($$select tests.seg_count('{"level_ids": [%s], "statuses": ["active"], "batch": "2010"}')$$, '"' || :'gold' || '"'), 2, 'level + status + batch');
select tests.expect_count(format($$select tests.seg_count('{"level_ids": [%s], "statuses": ["grace"]}')$$, '"' || :'silver' || '"'), 0, 'nothing matches');
select tests.expect_count($$select tests.seg_count('{"statuses": ["archived"]}')$$, 1, 'archived only when asked for');

-- =============================================================================================
\echo '== 2. Drafts: owners and admins write content only'
-- =============================================================================================
set local role authenticated;
select set_config('request.jwt.claim.sub', :'owner_a', true) \g /dev/null
insert into membership.announcements (id, org_id, subject, body, segment, created_by)
values ('e9100000-0000-4000-8000-000000000001', :'org_a', 'Reunion for {{level}}',
        'Hi {{name}}, see you at the <b>reunion</b>!', jsonb_build_object('level_ids', jsonb_build_array(:'gold'), 'statuses', '["active"]'::jsonb, 'batch', '2010'), :'owner_a');
select 'PASS: Org A owner creates a draft';
select tests.expect_error(format($$insert into membership.announcements (org_id, subject, body, sent_at) values (%L, 's', 'b', now())$$, :'org_a'),
  '42501', 'a client cannot insert an announcement as already sent');
select tests.expect_error($$update membership.announcements set sent_at = now() where id = 'e9100000-0000-4000-8000-000000000001'$$,
  '42501', 'a client cannot mark an announcement sent');
select tests.expect_error($$update membership.announcements set recipient_count = 99 where id = 'e9100000-0000-4000-8000-000000000001'$$,
  '42501', 'a client cannot set the recipient count');
select tests.expect_error(format($$insert into membership.announcements (org_id, subject, body) values (%L, 'Tax', 'Your TIN {{tin}}')$$, :'org_a'),
  '23514', 'an unknown merge field in an announcement is refused');
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub', :'treasurer_a', true) \g /dev/null
select tests.expect_error(format($$insert into membership.announcements (org_id, subject, body) values (%L, 's', 'b')$$, :'org_a'),
  '42501', 'Org A treasurer cannot create an announcement');
select tests.expect_error($$select membership.send_announcement('e9100000-0000-4000-8000-000000000001')$$, '42501',
  'Org A treasurer cannot send');
select set_config('request.jwt.claim.sub', :'admin_b', true) \g /dev/null
select tests.expect_error($$select membership.send_announcement('e9100000-0000-4000-8000-000000000001')$$, '42501',
  'Org B admin cannot send an Org A announcement');
select tests.expect_count($$select count(*) from membership.announcements where id = 'e9100000-0000-4000-8000-000000000001'$$, 0,
  'Org B admin cannot read the Org A draft');
select set_config('request.jwt.claim.sub', :'ana_user', true) \g /dev/null
select tests.expect_count($$select count(*) from membership.announcements where id = 'e9100000-0000-4000-8000-000000000001'$$, 0,
  'a member cannot read a draft');
select tests.expect_error($$select membership.send_announcement('e9100000-0000-4000-8000-000000000001')$$, '42501',
  'a member cannot send');
select set_config('request.jwt.claim.sub', :'platform_user', true) \g /dev/null
select tests.expect_error($$select membership.send_announcement('e9100000-0000-4000-8000-000000000001')$$, '42501',
  'platform admin cannot send');
reset role;

-- =============================================================================================
\echo '== 3. Send: one queued outbox row per recipient, once'
-- =============================================================================================
set local role authenticated;
select set_config('request.jwt.claim.sub', :'owner_a', true) \g /dev/null
select tests.expect_count($$select membership.send_announcement('e9100000-0000-4000-8000-000000000001')$$, 2,
  'sending to Gold / active / 2010 reaches 2 members');
select tests.expect_error($$select membership.send_announcement('e9100000-0000-4000-8000-000000000001')$$, '55000',
  'sending the same announcement again is refused');
select tests.expect_error($$update membership.announcements set subject = 'Changed' where id = 'e9100000-0000-4000-8000-000000000001'$$,
  '55000', 'a sent announcement cannot be edited');
select tests.expect_rows($$delete from membership.announcements where id = 'e9100000-0000-4000-8000-000000000001'$$, 0,
  'a sent announcement cannot be deleted');
reset role;

select tests.expect_count($$select count(*) from membership.outbox where template = 'announcement' and payload ->> 'announcement_id' = 'e9100000-0000-4000-8000-000000000001' and status = 'queued'$$,
  2, 'exactly 2 queued outbox rows (not doubled by the second send)');
select tests.expect_count($$select count(*) from membership.announcement_recipients where announcement_id = 'e9100000-0000-4000-8000-000000000001'$$,
  2, 'exactly 2 recipient rows');
select tests.expect_text($$select string_agg(to_email, ',' order by to_email) from membership.outbox where payload ->> 'announcement_id' = 'e9100000-0000-4000-8000-000000000001'$$,
  'mem09.s1@example.com,mem09.s2@example.com', 'addresses come from the member rows');
select tests.expect_text($$select payload ->> 'subject' || ' | ' || (payload ->> 'text') from membership.outbox where to_email = 'mem09.s1@example.com' and template = 'announcement'$$,
  'Reunion for MEM09 Gold | Hi Seg One, see you at the <b>reunion</b>!', 'rendered per member; HTML kept as text');
select tests.expect_text($$select recipient_count::text || ' ' || (sent_at is not null)::text || ' ' || sent_by::text from membership.announcements where id = 'e9100000-0000-4000-8000-000000000001'$$,
  '2 true b0000000-0000-4000-8000-000000000001', 'sent time, count and sender recorded');
select tests.expect_count($$select count(*) from membership.audit_log where action = 'announcement.send' and target_id = 'e9100000-0000-4000-8000-000000000001'$$,
  1, 'one audit row');

-- 0 recipients: refused, nothing written, still a draft.
set local role authenticated;
select set_config('request.jwt.claim.sub', :'owner_a', true) \g /dev/null
insert into membership.announcements (id, org_id, subject, body, segment)
values ('e9100000-0000-4000-8000-000000000002', :'org_a', 'Nobody', 'Hi', jsonb_build_object('level_ids', jsonb_build_array(:'silver'), 'statuses', '["grace"]'::jsonb));
select tests.expect_error($$select membership.send_announcement('e9100000-0000-4000-8000-000000000002')$$, '22023',
  'a segment with 0 recipients is refused');
-- Another org's level: refused.
insert into membership.announcements (id, org_id, subject, body, segment)
values ('e9100000-0000-4000-8000-000000000003', :'org_a', 'Foreign', 'Hi', '{"level_ids": ["c0000000-0000-4000-8000-000000000022"]}');
select tests.expect_error($$select membership.send_announcement('e9100000-0000-4000-8000-000000000003')$$, '22023',
  'a segment with an Org B level is refused');
select tests.expect_rows($$delete from membership.announcements where id = 'e9100000-0000-4000-8000-000000000003'$$, 1,
  'a draft can be deleted');
reset role;
select tests.expect_text($$select coalesce(sent_at::text, 'draft') from membership.announcements where id = 'e9100000-0000-4000-8000-000000000002'$$,
  'draft', 'the empty-segment announcement stays a draft');
select tests.expect_count($$select count(*) from membership.outbox where payload ->> 'announcement_id' in ('e9100000-0000-4000-8000-000000000002', 'e9100000-0000-4000-8000-000000000003')$$,
  0, 'refused sends wrote no outbox rows');

-- =============================================================================================
\echo '== 4. What members see'
-- =============================================================================================
-- Link Seg One to Ana's account in a second org-A member row is not possible (one per org), so
-- give Seg One a fresh fake account.
\set seg_user b0000000-0000-4000-8000-0000000009c2
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token,
  email_change_token_new, email_change)
values ('00000000-0000-0000-0000-000000000000', :'seg_user', 'authenticated', 'authenticated',
  'mem09.s1@example.com', '', now(), '{}'::jsonb, '{}'::jsonb, now(), now(), '', '', '', '');
update membership.members set profile_id = :'seg_user' where email = 'mem09.s1@example.com';

set local role authenticated;
select set_config('request.jwt.claim.sub', :'seg_user', true) \g /dev/null
select tests.expect_count($$select count(*) from membership.announcements where id = 'e9100000-0000-4000-8000-000000000001'$$, 1,
  'a recipient sees the sent announcement');
select tests.expect_count($$select count(*) from membership.announcements where id = 'e9100000-0000-4000-8000-000000000002'$$, 0,
  'a recipient does not see a draft');
select tests.expect_text($$select text from membership.announcement_recipients$$, 'Hi Seg One, see you at the <b>reunion</b>!',
  'a recipient reads only their own recipient row, as rendered for them');
select tests.expect_count($$select count(*) from membership.outbox$$, 0, 'a recipient cannot read the outbox');
select set_config('request.jwt.claim.sub', :'ana_user', true) \g /dev/null
select tests.expect_count($$select count(*) from membership.announcements where id = 'e9100000-0000-4000-8000-000000000001'$$, 0,
  'a member of the org who was not in the segment does not see it');
select tests.expect_count($$select count(*) from membership.announcement_recipients$$, 0, 'and reads no recipient rows');
select tests.expect_error(format($$insert into membership.announcement_recipients (org_id, announcement_id, member_id, subject, text) values (%L, 'e9100000-0000-4000-8000-000000000002', %L, 's', 't')$$, :'org_a', :'ana'),
  '42501', 'nobody writes recipient rows directly');
select set_config('request.jwt.claim.sub', :'admin_b', true) \g /dev/null
select tests.expect_count($$select count(*) from membership.announcement_recipients where org_id = 'a0000000-0000-4000-8000-000000000001'$$, 0,
  'Org B admin reads no Org A recipient rows');
select set_config('request.jwt.claim.sub', :'platform_user', true) \g /dev/null
select tests.expect_count($$select count(*) from membership.announcement_recipients where announcement_id = 'e9100000-0000-4000-8000-000000000001'$$, 2,
  'platform admin reads recipient rows');
reset role;

set local role anon;
select tests.expect_error($$select count(*) from membership.announcement_recipients$$, '42501', 'anon cannot read recipient rows');
select tests.expect_error($$select membership.send_announcement('e9100000-0000-4000-8000-000000000001')$$, '42501', 'anon cannot send');
reset role;

-- A profile delete still clears sent_by on a sent announcement (the guard allows it).
select tests.expect_rows($$update membership.announcements set sent_by = null, created_by = null where id = 'e9100000-0000-4000-8000-000000000001'$$, 1,
  'clearing sent_by / created_by (on delete set null) is allowed after sending');

\echo '== done'
rollback;
