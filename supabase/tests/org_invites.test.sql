-- Checks for MEM-01-2 (officer invitations): invite_officer, claim_my_invitations, org_invites RLS,
-- and the org settings / branding update rules.
--
-- Run on a LOCAL throwaway Postgres 16 only (see README "SQL tests"), after the migrations and seed:
--   psql -v ON_ERROR_STOP=1 -f supabase/tests/00_local_supabase_stub.sql \
--        -f supabase/migrations/20261207000000_init_membership_schema.sql \
--        -f supabase/migrations/20261207010000_data_foundation.sql \
--        -f supabase/migrations/20261207020000_foundation_fixes.sql \
--        -f supabase/migrations/20261209000000_org_invites.sql \
--        -f supabase/seed.sql \
--        -f supabase/tests/org_invites.test.sql
-- Runs in one transaction and rolls back.
--
-- Seed actors: org1 (sample-alumni) a..01: owner b..01, treasurer b..02, member b..05; org2 a..02: owner b..03.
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

grant execute on all functions in schema tests to anon, authenticated;

-- Invitees: one with a confirmed email, one never confirmed, one stranger.
insert into auth.users (id, email, email_confirmed_at)
values ('b0000000-0000-4000-8000-0000000000c1', 'new.officer@example.com', now()),
       ('b0000000-0000-4000-8000-0000000000c2', 'unconfirmed.officer@example.com', null),
       ('b0000000-0000-4000-8000-0000000000c3', 'stranger@example.com', now());

\echo '== 1. Owner invites an officer: one invite + exactly one queued outbox row'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
set role authenticated;
select membership.invite_officer('a0000000-0000-4000-8000-000000000001', '  New.Officer@Example.com ', 'admin') \g /dev/null
select tests.expect_count($$select count(*) from membership.org_invites
  where org_id = 'a0000000-0000-4000-8000-000000000001' and email = 'new.officer@example.com' and role = 'admin' and accepted_at is null$$,
  1, 'invite stored with normalized email and role');
select tests.expect_count($$select count(*) from membership.outbox
  where org_id = 'a0000000-0000-4000-8000-000000000001' and to_email = 'new.officer@example.com'
    and template = 'officer_invite' and status = 'queued' and payload ->> 'role' = 'admin'$$,
  1, 'exactly one queued outbox row with the invitee email and role');
select tests.expect_count($$select count(*) from membership.outbox
  where to_email = 'new.officer@example.com' and (status <> 'queued' or sent_at is not null)$$,
  0, 'the invite email is not marked sent');

\echo '== 2. Re-inviting the same email updates the pending invite (no duplicate)'
select membership.invite_officer('a0000000-0000-4000-8000-000000000001', 'new.officer@example.com', 'treasurer') \g /dev/null
select tests.expect_count($$select count(*) from membership.org_invites
  where org_id = 'a0000000-0000-4000-8000-000000000001' and email = 'new.officer@example.com' and accepted_at is null$$,
  1, 'still one pending invite');
select tests.expect_count($$select count(*) from membership.org_invites
  where email = 'new.officer@example.com' and role = 'treasurer'$$, 1, 'role updated to the latest one');
select tests.expect_count($$select count(*) from membership.outbox where to_email = 'new.officer@example.com'$$,
  2, 'each invite or resend queues one row');

\echo '== 3. Invalid or disallowed invites'
select tests.expect_error($$select membership.invite_officer('a0000000-0000-4000-8000-000000000001', 'not-an-email', 'admin')$$, '22023', 'bad email rejected');
select tests.expect_error($$select membership.invite_officer('a0000000-0000-4000-8000-000000000001', 'x@example.com', 'boss')$$, '22023', 'unknown role rejected');
select tests.expect_error($$select membership.invite_officer('a0000000-0000-4000-8000-000000000001', 'alumni.treasurer@example.com', 'admin')$$, 'MI001', 'existing officer rejected');
select tests.expect_error($$select membership.invite_officer('a0000000-0000-4000-8000-000000000002', 'x@example.com', 'admin')$$, '42501', 'owner of org 1 cannot invite to org 2');
select tests.expect_count($$select count(*) from membership.org_invites where email in ('not-an-email', 'x@example.com')$$, 0, 'rejected calls create no invite');

\echo '== 4. Direct writes to org_invites are denied'
select tests.expect_error($$insert into membership.org_invites (org_id, email, role) values ('a0000000-0000-4000-8000-000000000001', 'direct@example.com', 'admin')$$, '42501', 'no direct insert');
select tests.expect_error($$update membership.org_invites set role = 'owner'$$, '42501', 'no direct update');
select tests.expect_error($$delete from membership.org_invites$$, '42501', 'no direct delete');
reset role;

\echo '== 5. Treasurer, member and anon cannot invite or read invites'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
set role authenticated;
select tests.expect_error($$select membership.invite_officer('a0000000-0000-4000-8000-000000000001', 'x@example.com', 'treasurer')$$, '42501', 'treasurer cannot invite');
select tests.expect_count($$select count(*) from membership.org_invites$$, 0, 'treasurer reads no invites');
reset role;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000005', false) \g /dev/null
set role authenticated;
select tests.expect_error($$select membership.invite_officer('a0000000-0000-4000-8000-000000000001', 'x@example.com', 'treasurer')$$, '42501', 'member cannot invite');
select tests.expect_count($$select count(*) from membership.org_invites$$, 0, 'member reads no invites');
reset role;
set role anon;
select tests.expect_error($$select membership.invite_officer('a0000000-0000-4000-8000-000000000001', 'x@example.com', 'treasurer')$$, '42501', 'anon cannot invite');
select tests.expect_error($$select membership.claim_my_invitations()$$, '42501', 'anon cannot claim');
reset role;

\echo '== 6. Org isolation of invites; only an owner invites owners'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000003', false) \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from membership.org_invites where org_id = 'a0000000-0000-4000-8000-000000000001'$$, 0, 'org 2 owner cannot read org 1 invites');
select membership.invite_officer('a0000000-0000-4000-8000-000000000002', 'cycling.guest@example.com', 'admin') \g /dev/null
select tests.expect_count($$select count(*) from membership.org_invites where org_id = 'a0000000-0000-4000-8000-000000000002'$$, 1, 'org 2 owner reads own invites');
reset role;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000004', false) \g /dev/null
set role authenticated;
select tests.expect_error($$select membership.invite_officer('a0000000-0000-4000-8000-000000000002', 'second.owner@example.com', 'owner')$$, '42501', 'admin cannot invite an owner');
select membership.invite_officer('a0000000-0000-4000-8000-000000000002', 'second.admin@example.com', 'admin') \g /dev/null
select tests.expect_count($$select count(*) from membership.org_invites where org_id = 'a0000000-0000-4000-8000-000000000002'$$, 2, 'admin invites and reads invites');
reset role;

\echo '== 7. The invited person signs in and gets the invited role'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-0000000000c1', false) \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from membership.org_roles where profile_id = 'b0000000-0000-4000-8000-0000000000c1'$$, 0, 'no role before claiming');
select tests.expect_count($$select membership.claim_my_invitations()$$, 1, 'one invitation accepted');
select tests.expect_count($$select count(*) from membership.org_roles
  where profile_id = 'b0000000-0000-4000-8000-0000000000c1' and org_id = 'a0000000-0000-4000-8000-000000000001' and role = 'treasurer'$$,
  1, 'invited role (latest: treasurer) granted');
select tests.expect_count($$select count(*) from membership.organizations where slug = 'sample-alumni'$$, 1, 'invitee now reads the org (switcher source)');
select tests.expect_count($$select membership.claim_my_invitations()$$, 0, 'claiming again accepts nothing');
select tests.expect_count($$select count(*) from membership.org_roles where profile_id = 'b0000000-0000-4000-8000-0000000000c1'$$, 1, 'no duplicate role');
reset role;

\echo '== 8. Other people cannot claim someone else''s invite'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
set role authenticated;
select membership.invite_officer('a0000000-0000-4000-8000-000000000001', 'unconfirmed.officer@example.com', 'admin') \g /dev/null
select membership.invite_officer('a0000000-0000-4000-8000-000000000001', 'stranger.target@example.com', 'admin') \g /dev/null
reset role;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-0000000000c2', false) \g /dev/null
set role authenticated;
select tests.expect_count($$select membership.claim_my_invitations()$$, 0, 'unconfirmed email claims nothing');
reset role;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-0000000000c3', false) \g /dev/null
set role authenticated;
select tests.expect_count($$select membership.claim_my_invitations()$$, 0, 'a different email claims nothing');
select tests.expect_count($$select count(*) from membership.org_roles where profile_id = 'b0000000-0000-4000-8000-0000000000c3'$$, 0, 'stranger got no role');
reset role;

\echo '== 9. Owners and admins edit branding and settings; treasurer and member cannot'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
set role authenticated;
update membership.organizations
  set name = 'Sample Alumni Renamed', primary_color = '#0f766e',
      settings = settings || '{"membership_year": "anniversary", "grace_days": 45}'::jsonb
  where id = 'a0000000-0000-4000-8000-000000000001';
select tests.expect_count($$select count(*) from membership.organizations
  where id = 'a0000000-0000-4000-8000-000000000001' and name = 'Sample Alumni Renamed' and primary_color = '#0f766e'
    and settings ->> 'membership_year' = 'anniversary' and (settings ->> 'grace_days')::int = 45$$, 1, 'owner updated name, colour, year and grace days');
select tests.expect_error($$update membership.organizations set primary_color = 'red' where id = 'a0000000-0000-4000-8000-000000000001'$$, '23514', 'colour that is not 6-digit hex rejected');
select tests.expect_error($$update membership.organizations set primary_color = '#12345' where id = 'a0000000-0000-4000-8000-000000000001'$$, '23514', '5-digit hex rejected');
select tests.expect_error($$update membership.organizations set primary_color = '#12345g' where id = 'a0000000-0000-4000-8000-000000000001'$$, '23514', 'non-hex digit rejected');
select tests.expect_error($$update membership.organizations set settings = settings || '{"grace_days": 400}'::jsonb where id = 'a0000000-0000-4000-8000-000000000001'$$, '23514', 'grace days over 365 rejected');
select tests.expect_error($$update membership.organizations set settings = settings || '{"plan": "pro"}'::jsonb where id = 'a0000000-0000-4000-8000-000000000001'$$, '42501', 'plan cannot be changed by an owner');
reset role;

select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
set role authenticated;
update membership.organizations set name = 'Hijacked' where id = 'a0000000-0000-4000-8000-000000000001';
select tests.expect_count($$select count(*) from membership.organizations where name = 'Hijacked'$$, 0, 'treasurer cannot rename the org');
reset role;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000005', false) \g /dev/null
set role authenticated;
update membership.organizations set primary_color = '#000000' where id = 'a0000000-0000-4000-8000-000000000001';
select tests.expect_count($$select count(*) from membership.organizations where primary_color = '#000000'$$, 0, 'member cannot change branding');
reset role;

\echo '== 10. The public landing view exposes no member data'
set role anon;
select tests.expect_count($$select count(*) from membership.public_organizations where slug = 'sample-alumni'$$, 1, 'anon reads the public org row');
select tests.expect_error($$select count(*) from membership.org_invites$$, '42501', 'anon cannot read invites');
select tests.expect_error($$select count(*) from membership.members$$, '42501', 'anon cannot read members');
select tests.expect_error($$select count(*) from membership.outbox$$, '42501', 'anon cannot read the outbox');
reset role;

\echo '== ALL CHECKS PASSED'
rollback;
