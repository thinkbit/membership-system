-- Checks for MEM-09-1 (communications: core), migration 20261216051800_communications_core.sql:
--   * membership.render_merge_fields() fills name, level, expiry, amount and org like
--     renderMergeFields() in src/lib/domain/email-template.ts (missing values become '—', one
--     pass, unknown fields and HTML left as typed); email_template_unknown_fields() finds {{tin}}
--   * email_templates refuses unknown merge fields, two-line subjects and duplicate names (any case)
--   * RLS: owners and admins of the org read and write templates; treasurers, members, other orgs
--     and anon do not; platform admins read only
--   * queue_template_email(): owner/admin only, member of the same org only, recipient from the
--     member row, one queued outbox row with the rendered subject and text, ₱ amount from the open
--     invoice (else the level's dues), an audit row; members cannot insert outbox rows themselves
-- Run with: bash supabase/tests/run.sh communications_core (local throwaway Postgres only).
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

-- =============================================================================================
\echo '== 1. Merge field rendering (same cases as src/lib/domain/email-template.test.ts)'
-- =============================================================================================
\set vals '{"name": "Ana Sample", "level": "Regular", "expiry": "31 Dec 2026", "amount": "₱1,500.00", "org": "Sample Alumni Association"}'
select tests.expect_text(format($$select membership.render_merge_fields(%L, %L)$$,
  'Hi {{name}}, your {{level}} membership ends on {{expiry}}. Please pay {{amount}} to {{org}}.', :'vals'),
  'Hi Ana Sample, your Regular membership ends on 31 Dec 2026. Please pay ₱1,500.00 to Sample Alumni Association.',
  'fills name, level, expiry, amount (₱1,500.00) and org');
select tests.expect_text(format($$select membership.render_merge_fields(%L, %L)$$,
  E'{{ name }} / {{name}} / {{\tname }}', :'vals'), 'Ana Sample / Ana Sample / Ana Sample',
  'spaces inside the braces and repeats');
select tests.expect_text(format($$select membership.render_merge_fields(%L, %L)$$,
  'Expires {{expiry}}, due {{amount}}, again {{expiry}}.', '{"name": "Ana", "expiry": null, "amount": "   "}'),
  'Expires —, due —, again —.', 'missing or blank values become a dash');
select tests.expect_text(format($$select membership.render_merge_fields(%L, %L)$$, '{{name}} {{level}}', '{}'),
  '— —', 'no values at all');
select tests.expect_text(format($$select membership.render_merge_fields(%L, %L)$$,
  'TIN {{tin}}, {single} and {{{name}}}', :'vals'), 'TIN {{tin}}, {single} and {Ana Sample}',
  'unknown fields and plain braces are left as typed');
select tests.expect_text(format($$select membership.render_merge_fields(%L, %L)$$,
  '{{name}} on {{level}}', '{"name": "{{level}}", "level": "Regular"}'), '{{level}} on Regular',
  'a value that looks like a merge field is not filled again (one pass)');
select tests.expect_text(format($$select membership.render_merge_fields(%L, %L)$$,
  '<b>Hello</b> {{name}}', '{"name": "<script>alert(1)</script> \\1 &"}'), '<b>Hello</b> <script>alert(1)</script> \1 &',
  'HTML, backslashes and & are kept as plain text');
select tests.expect_text($$select array_to_string(membership.email_template_unknown_fields('{{tin}} {{name}} {{ Name }} {{tin}} {{}}'), ',')$$,
  'tin,Name,', 'unknown fields once each, in order (like findUnknownMergeFields)');
select tests.expect_count($$select cardinality(membership.email_template_unknown_fields('{{name}} {{level}} {{expiry}} {{amount}} {{org}} {x}'))$$,
  0, 'all known fields: nothing unknown');

-- =============================================================================================
\echo '== 2. Templates: owners and admins only'
-- =============================================================================================
set local role authenticated;
select set_config('request.jwt.claim.sub', :'owner_a', true) \g /dev/null
insert into membership.email_templates (id, org_id, name, subject, body, created_by)
values ('e9000000-0000-4000-8000-000000000001', :'org_a', 'Dues reminder', 'Dues for {{name}}',
        E'Hi {{name}},\nYour {{level}} dues of {{amount}} are due. Membership ends {{expiry}}.\n{{org}}', :'owner_a');
select 'PASS: Org A owner creates a template';
select tests.expect_error(format($$insert into membership.email_templates (org_id, name, subject, body) values (%L, 'Tax', 'TIN', 'Your TIN is {{tin}}')$$, :'org_a'),
  '23514', 'a template with {{tin}} is refused');
select tests.expect_error(format($$insert into membership.email_templates (org_id, name, subject, body) values (%L, 'Tax2', '{{tin}}', 'ok')$$, :'org_a'),
  '23514', 'an unknown field in the subject is refused');
select tests.expect_error(format($$insert into membership.email_templates (org_id, name, subject, body) values (%L, 'Two', E'a\nb', 'ok')$$, :'org_a'),
  '23514', 'a subject on two lines is refused');
select tests.expect_error(format($$insert into membership.email_templates (org_id, name, subject, body) values (%L, ' dues REMINDER ', 's', 'b')$$, :'org_a'),
  '23505', 'a second template with the same name (any case) is refused');
select tests.expect_error(format($$update membership.email_templates set body = 'TIN {{ tin }}' where id = %L$$, 'e9000000-0000-4000-8000-000000000001'),
  '23514', 'editing a template to add {{tin}} is refused');
select tests.expect_rows($$update membership.email_templates set org_id = 'a0000000-0000-4000-8000-000000000002', name = 'Dues reminder (edited)' where id = 'e9000000-0000-4000-8000-000000000001'$$,
  1, 'Org A owner edits the template');
reset role;
select tests.expect_text($$select org_id::text || ' ' || name from membership.email_templates where id = 'e9000000-0000-4000-8000-000000000001'$$,
  'a0000000-0000-4000-8000-000000000001 Dues reminder (edited)', 'an edit cannot move a template to another org');

set local role authenticated;
select set_config('request.jwt.claim.sub', :'admin_b', true) \g /dev/null
select tests.expect_count(format($$select count(*) from membership.email_templates where org_id = %L$$, :'org_a'), 0,
  'Org B admin cannot read Org A templates');
select tests.expect_error(format($$insert into membership.email_templates (org_id, name, subject, body) values (%L, 'X', 's', 'b')$$, :'org_a'),
  '42501', 'Org B admin cannot create a template in Org A');
select tests.expect_rows($$update membership.email_templates set name = 'Hacked' where id = 'e9000000-0000-4000-8000-000000000001'$$, 0,
  'Org B admin cannot edit an Org A template');
select tests.expect_rows($$delete from membership.email_templates where id = 'e9000000-0000-4000-8000-000000000001'$$, 0,
  'Org B admin cannot delete an Org A template');
insert into membership.email_templates (org_id, name, subject, body) values (:'org_b', 'Ride notice', 'Ride', 'Hi {{name}}');
select 'PASS: Org B admin creates a template in Org B';

select set_config('request.jwt.claim.sub', :'treasurer_a', true) \g /dev/null
select tests.expect_count($$select count(*) from membership.email_templates$$, 0, 'Org A treasurer reads no templates');
select tests.expect_error(format($$insert into membership.email_templates (org_id, name, subject, body) values (%L, 'T', 's', 'b')$$, :'org_a'),
  '42501', 'Org A treasurer cannot create a template');

select set_config('request.jwt.claim.sub', :'ana_user', true) \g /dev/null
select tests.expect_count($$select count(*) from membership.email_templates$$, 0, 'a member reads no templates');
select tests.expect_error(format($$insert into membership.email_templates (org_id, name, subject, body) values (%L, 'M', 's', 'b')$$, :'org_a'),
  '42501', 'a member cannot create a template');

select set_config('request.jwt.claim.sub', :'platform_user', true) \g /dev/null
select tests.expect_count($$select count(*) from membership.email_templates$$, 2, 'platform admin reads every template');
select tests.expect_error(format($$insert into membership.email_templates (org_id, name, subject, body) values (%L, 'P', 's', 'b')$$, :'org_a'),
  '42501', 'platform admin cannot create a template');
select tests.expect_rows($$update membership.email_templates set name = 'P' where id = 'e9000000-0000-4000-8000-000000000001'$$, 0,
  'platform admin cannot edit a template');
reset role;

set local role anon;
select tests.expect_error($$select count(*) from membership.email_templates$$, '42501', 'anon cannot read templates');
reset role;

-- =============================================================================================
\echo '== 3. Queue a template email to one member'
-- =============================================================================================
-- Ana: Regular level (₱500.00 dues), expiry 31 Dec 2026, one open invoice of ₱1,500.00.
update membership.invoices set status = 'void' where member_id = :'ana' and status = 'open';
update membership.members set level_id = 'c0000000-0000-4000-8000-000000000011', expires_on = date '2026-12-31',
  joined_on = date '2026-01-01', full_name = 'Ana <b>Sample</b>' where id = :'ana';
insert into membership.invoices (org_id, member_id, invoice_no, amount_centavos, due_on, period_start, status)
values (:'org_a', :'ana', 'MEM09-T-1', 150000, date '2026-12-31', date '2031-01-01', 'open');

set local role authenticated;
select set_config('request.jwt.claim.sub', :'owner_a', true) \g /dev/null
select membership.queue_template_email('e9000000-0000-4000-8000-000000000001', :'ana') as outbox_id \gset
reset role;
select tests.expect_text(format($$select to_email || ' ' || template || ' ' || status from membership.outbox where id = %L$$, :'outbox_id'),
  'alumni.member@example.com org.template queued', 'one queued outbox row to the member''s own email');
select tests.expect_text(format($$select payload ->> 'subject' from membership.outbox where id = %L$$, :'outbox_id'),
  'Dues for Ana <b>Sample</b>', 'subject rendered; HTML in the name kept as text');
select tests.expect_text(format($$select payload ->> 'text' from membership.outbox where id = %L$$, :'outbox_id'),
  E'Hi Ana <b>Sample</b>,\nYour Regular dues of ₱1,500.00 are due. Membership ends 31 Dec 2026.\nSample Alumni Association',
  'body rendered with level, the open invoice amount as ₱1,500.00, expiry as 31 Dec 2026 and the org');
select tests.expect_count(format($$select count(*) from membership.audit_log where action = 'template.email_queued' and target_id = %L and actor_id = %L$$, :'outbox_id', :'owner_a'),
  1, 'one audit row with the owner as actor');

-- Without an open invoice the amount is the level's dues; a lifetime member has no expiry.
update membership.invoices set status = 'void' where invoice_no = 'MEM09-T-1';
update membership.members set expires_on = null where id = :'ana';
select tests.expect_text(format($$select membership.render_merge_fields('{{amount}} {{expiry}}', membership.member_merge_values(%L, %L))$$, :'org_a', :'ana'),
  '₱500.00 —', 'no open invoice: the level''s dues; no expiry date: a dash');

set local role authenticated;
select set_config('request.jwt.claim.sub', :'owner_a', true) \g /dev/null
select tests.expect_error(format($$select membership.queue_template_email(%L, %L)$$, 'e9000000-0000-4000-8000-000000000001', :'ben'),
  'P0002', 'Org A owner cannot send to an Org B member');
select tests.expect_error(format($$select membership.queue_template_email(%L, %L)$$, gen_random_uuid(), :'ana'),
  '42501', 'an unknown template is refused like a foreign one');
select set_config('request.jwt.claim.sub', :'admin_b', true) \g /dev/null
select tests.expect_error(format($$select membership.queue_template_email(%L, %L)$$, 'e9000000-0000-4000-8000-000000000001', :'ana'),
  '42501', 'Org B admin cannot use an Org A template');
select set_config('request.jwt.claim.sub', :'treasurer_a', true) \g /dev/null
select tests.expect_error(format($$select membership.queue_template_email(%L, %L)$$, 'e9000000-0000-4000-8000-000000000001', :'ana'),
  '42501', 'Org A treasurer cannot queue a template email');
select set_config('request.jwt.claim.sub', :'ana_user', true) \g /dev/null
select tests.expect_error(format($$select membership.queue_template_email(%L, %L)$$, 'e9000000-0000-4000-8000-000000000001', :'ana'),
  '42501', 'a member cannot queue a template email');
select tests.expect_error(format($$insert into membership.outbox (org_id, to_email, template) values (%L, 'anyone@example.com', 'org.template')$$, :'org_a'),
  '42501', 'a member cannot insert an outbox row to any address');
select tests.expect_error(format($$select membership.member_merge_values(%L, %L)$$, :'org_a', :'ana'),
  '42501', 'member_merge_values() is internal');
select set_config('request.jwt.claim.sub', :'platform_user', true) \g /dev/null
select tests.expect_error(format($$select membership.queue_template_email(%L, %L)$$, 'e9000000-0000-4000-8000-000000000001', :'ana'),
  '42501', 'platform admin cannot queue a template email');
reset role;

set local role anon;
select tests.expect_error(format($$select membership.queue_template_email(%L, %L)$$, 'e9000000-0000-4000-8000-000000000001', :'ana'),
  '42501', 'anon cannot queue a template email');
reset role;

-- =============================================================================================
\echo '== 4. Outbox rows: owners and admins of the org and platform admins only'
-- =============================================================================================
set local role authenticated;
select set_config('request.jwt.claim.sub', :'owner_a', true) \g /dev/null
select tests.expect_count(format($$select count(*) from membership.outbox where id = %L$$, :'outbox_id'), 1, 'Org A owner reads the email');
select set_config('request.jwt.claim.sub', :'admin_b', true) \g /dev/null
select tests.expect_count(format($$select count(*) from membership.outbox where org_id = %L$$, :'org_a'), 0, 'Org B admin reads no Org A email');
select set_config('request.jwt.claim.sub', :'treasurer_a', true) \g /dev/null
select tests.expect_count(format($$select count(*) from membership.outbox where id = %L$$, :'outbox_id'), 0, 'Org A treasurer cannot read the outbox');
select set_config('request.jwt.claim.sub', :'ana_user', true) \g /dev/null
select tests.expect_count(format($$select count(*) from membership.outbox where id = %L$$, :'outbox_id'), 0, 'the member cannot read the outbox (not even her own email)');
select set_config('request.jwt.claim.sub', :'platform_user', true) \g /dev/null
select tests.expect_count(format($$select count(*) from membership.outbox where id = %L$$, :'outbox_id'), 1, 'platform admin reads the email');
reset role;

\echo '== done'
rollback;
