-- Checks for MEM-02-5 (sign-in & roles, stretch): the automatic audit trail and the owner-only
-- audit log (migration 20261211003441_audit_log_viewer.sql).
--   1. Creating, editing or deleting a membership level, member, invoice, payment or officer role
--      writes exactly ONE audit_log row with the actor (auth.uid()), the action and the correct
--      before/after values (creates: after = new row; updates: only changed columns; deletes:
--      before = old row). No-op updates and level reorders (sort_order only) write nothing.
--   2. Only the owner (and platform admins) can read the log: admins, treasurers, members and
--      anon cannot, through the table or list_audit_log(). list_audit_log() is newest first and
--      pages with a keyset cursor.
--   3. Nobody can edit or delete audit_log rows: API roles, and the table owner (superuser) too
--      (trigger), including TRUNCATE. Deleting an organization still removes its log, and deleting
--      a user still sets actor_id to null.
--
-- Run on a LOCAL throwaway Postgres 16 only: bash supabase/tests/run.sh audit_log_viewer
-- Runs in one transaction and rolls back.
--
-- Seed: org1 (sample-alumni) a..01: owner b..01, treasurer b..02, member b..05 (SAA-00001).
--       org2 (sample-cycling) a..02: owner b..03, admin b..04.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset tuples_only on
\pset format unaligned

begin;

create schema tests;
grant usage on schema tests to anon, authenticated, service_role;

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

create function tests.expect_ok(stmt text, label text) returns text
language plpgsql as $$
begin
  execute stmt;
  return 'PASS: ' || label;
exception when others then
  raise exception 'FAIL: % -> % %', label, sqlstate, sqlerrm;
end;
$$;

-- Number of audit rows for one target (runs as the test superuser, so RLS does not hide rows).
create function tests.audit_rows(target uuid) returns bigint
language sql security definer as $$
  select count(*) from membership.audit_log where target_id = target;
$$;

-- Every audit row, whoever runs the check (section 1 checks run as treasurers and members).
create function tests.audit() returns setof membership.audit_log
language sql security definer as $$
  select * from membership.audit_log;
$$;

-- The latest audit row for one target, as text: action|actor|before|after.
create function tests.last_audit(target uuid) returns text
language sql security definer as $$
  select l.action || '|' || coalesce(l.actor_id::text, 'system') || '|'
         || coalesce(l.before::text, 'null') || '|' || coalesce(l.after::text, 'null')
  from membership.audit_log l
  where l.target_id = target
  order by l.created_at desc, l.id desc
  limit 1;
$$;

create function tests.expect_text(actual text, expected text, label text) returns text
language plpgsql as $$
begin
  if actual is distinct from expected then
    raise exception 'FAIL: % -> got %, expected %', label, actual, expected;
  end if;
  return 'PASS: ' || label;
end;
$$;

grant execute on all functions in schema tests to anon, authenticated, service_role;

create function tests.act_as(uid text) returns void
language sql as $$
  select set_config('request.jwt.claim.sub', uid, false);
$$;
grant execute on function tests.act_as(text) to anon, authenticated;

-- Extra fake users (all @example.com): e5 becomes an officer of org1, e7 is a platform admin.
insert into auth.users (id, email, email_confirmed_at) values
  ('e0000000-0000-4000-8000-0000000000e5', 'audit.officer@example.com',  now()),
  ('e0000000-0000-4000-8000-0000000000e7', 'audit.platform@example.com', now());
insert into membership.user_roles (user_id, role) values ('e0000000-0000-4000-8000-0000000000e7', 'admin');

-- =============================================================================================
\echo '== 1a. Membership level: create, edit, delete (owner)'
-- =============================================================================================
select tests.act_as('b0000000-0000-4000-8000-000000000001') \g /dev/null
set role authenticated;

insert into membership.membership_levels (id, org_id, name, dues_centavos, period, approval, sort_order)
values ('f0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'Audit Level', 12300, 'year', 'auto', 9);
select tests.expect_count($$select tests.audit_rows('f0000000-0000-4000-8000-000000000001')$$, 1,
  'creating a level writes one audit row');
select tests.expect_count($$select count(*) from tests.audit()
  where target_id = 'f0000000-0000-4000-8000-000000000001' and action = 'membership_level.create'
    and actor_id = 'b0000000-0000-4000-8000-000000000001' and target_table = 'membership_levels'
    and before is null and after ->> 'name' = 'Audit Level' and (after ->> 'dues_centavos')::int = 12300$$, 1,
  'level create row: actor = owner, before null, after = the new row');

update membership.membership_levels set dues_centavos = 45600, description = 'Now with a description'
where id = 'f0000000-0000-4000-8000-000000000001';
select tests.expect_count($$select tests.audit_rows('f0000000-0000-4000-8000-000000000001')$$, 2,
  'editing a level writes exactly one more row');
select tests.expect_text(tests.last_audit('f0000000-0000-4000-8000-000000000001'),
  'membership_level.update|b0000000-0000-4000-8000-000000000001|{"description": null, "dues_centavos": 12300}|{"description": "Now with a description", "dues_centavos": 45600}',
  'level update row holds only the changed columns, before and after');

update membership.membership_levels set dues_centavos = 45600 where id = 'f0000000-0000-4000-8000-000000000001';
update membership.membership_levels set sort_order = 1 where id = 'f0000000-0000-4000-8000-000000000001';
select tests.expect_count($$select tests.audit_rows('f0000000-0000-4000-8000-000000000001')$$, 2,
  'a no-op update and a sort_order-only update write nothing');

-- Officers never delete levels (MEM-03: archive only, no delete policy); archiving is an edit.
select tests.expect_count($$with d as (delete from membership.membership_levels
  where id = 'f0000000-0000-4000-8000-000000000001' returning 1) select count(*) from d$$, 0,
  'officers cannot delete a level (archive only)');
update membership.membership_levels set active = false where id = 'f0000000-0000-4000-8000-000000000001';
select tests.expect_text(tests.last_audit('f0000000-0000-4000-8000-000000000001'),
  'membership_level.update|b0000000-0000-4000-8000-000000000001|{"active": true}|{"active": false}',
  'archiving a level writes one update row (active true -> false)');
select tests.expect_count($$select tests.audit_rows('f0000000-0000-4000-8000-000000000001')$$, 3,
  'the denied delete wrote nothing, the archive exactly one row');
reset role;

-- A level deleted by the system (SQL editor / service role) is logged with no actor.
select tests.act_as('') \g /dev/null
delete from membership.membership_levels where id = 'f0000000-0000-4000-8000-000000000001';
select tests.expect_count($$select count(*) from tests.audit()
  where target_id = 'f0000000-0000-4000-8000-000000000001' and action = 'membership_level.delete'
    and actor_id is null and before ->> 'name' = 'Audit Level' and (before ->> 'dues_centavos')::int = 45600
    and after is null$$, 1,
  'deleting a level writes one row: before = the old row, after null, actor null for the system');

-- =============================================================================================
\echo '== 1b. Member: create, edit, delete (owner); a member edits their own row'
-- =============================================================================================
select tests.act_as('b0000000-0000-4000-8000-000000000001') \g /dev/null
set role authenticated;
insert into membership.members (id, org_id, email, full_name, level_id)
values ('f0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001',
        'audit.member@example.com', 'Audit Sample', 'c0000000-0000-4000-8000-000000000011');
select tests.expect_count($$select count(*) from tests.audit()
  where target_id = 'f0000000-0000-4000-8000-000000000002' and action = 'member.create'
    and actor_id = 'b0000000-0000-4000-8000-000000000001' and after ->> 'full_name' = 'Audit Sample'$$, 1,
  'creating a member writes one audit row with the new values');

update membership.members set full_name = 'Audit Sample Renamed', batch = '1999'
where id = 'f0000000-0000-4000-8000-000000000002';
select tests.expect_count($$select tests.audit_rows('f0000000-0000-4000-8000-000000000002')$$, 2,
  'editing a member writes exactly one more row');
select tests.expect_text(tests.last_audit('f0000000-0000-4000-8000-000000000002'),
  'member.update|b0000000-0000-4000-8000-000000000001|{"batch": null, "full_name": "Audit Sample"}|{"batch": "1999", "full_name": "Audit Sample Renamed"}',
  'member update row holds the changed columns, before and after');
reset role;

select tests.act_as('b0000000-0000-4000-8000-000000000005') \g /dev/null
set role authenticated;
update membership.members set directory_opt_in = not directory_opt_in
where profile_id = 'b0000000-0000-4000-8000-000000000005' and org_id = 'a0000000-0000-4000-8000-000000000001';
reset role;
select tests.expect_count($$select count(*) from tests.audit() l
  join membership.members m on m.id = l.target_id
  where m.profile_id = 'b0000000-0000-4000-8000-000000000005' and l.action = 'member.update'
    and l.actor_id = 'b0000000-0000-4000-8000-000000000005' and l.after ? 'directory_opt_in'$$, 1,
  'a member changing their own row is logged with the member as actor');

-- =============================================================================================
\echo '== 1c. Invoice and payment: create, edit, delete (treasurer)'
-- =============================================================================================
select tests.act_as('b0000000-0000-4000-8000-000000000002') \g /dev/null
set role authenticated;
insert into membership.invoices (id, org_id, member_id, invoice_no, amount_centavos, due_on)
values ('f0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001',
        'f0000000-0000-4000-8000-000000000002', 'AUD-00001', 50000, current_date + 30);
select tests.expect_count($$select count(*) from tests.audit()
  where target_id = 'f0000000-0000-4000-8000-000000000003' and action = 'invoice.create'
    and actor_id = 'b0000000-0000-4000-8000-000000000002' and target_table = 'invoices'
    and (after ->> 'amount_centavos')::int = 50000 and after ->> 'status' = 'open'$$, 1,
  'creating an invoice writes one audit row with the treasurer as actor');

insert into membership.payments (id, org_id, invoice_id, amount_centavos, method, reference_no)
values ('f0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001',
        'f0000000-0000-4000-8000-000000000003', 50000, 'gcash', 'AUDIT-REF-1');
select tests.expect_count($$select count(*) from tests.audit()
  where target_id = 'f0000000-0000-4000-8000-000000000004' and action = 'payment.create'
    and after ->> 'status' = 'pending' and after ->> 'reference_no' = 'AUDIT-REF-1'$$, 1,
  'recording a payment writes one audit row');

-- Officers change payments only through the MEM-06 functions: a direct UPDATE is refused by RLS
-- (no row changes) and logs nothing.
select tests.expect_count($$with u as (update membership.payments set status = 'rejected'
  where id = 'f0000000-0000-4000-8000-000000000004' returning 1) select count(*) from u$$, 0,
  'a direct payment update by the treasurer changes nothing (RLS since MEM-06-2)');
select tests.expect_count($$select tests.audit_rows('f0000000-0000-4000-8000-000000000004')$$, 1,
  'the refused direct update writes no audit row');

-- Rejecting goes through reject_payment(), which writes its own payment.reject row: exactly one.
select tests.expect_ok($$select membership.reject_payment('f0000000-0000-4000-8000-000000000004', 'Blurry proof (sample).')$$,
  'the treasurer rejects the payment with reject_payment()');
select tests.expect_count($$select tests.audit_rows('f0000000-0000-4000-8000-000000000004')$$, 2,
  'rejecting a payment writes exactly one more row');
select tests.expect_count($$select count(*) from tests.audit()
  where target_id = 'f0000000-0000-4000-8000-000000000004' and action = 'payment.reject'
    and actor_id = 'b0000000-0000-4000-8000-000000000002'
    and before = '{"status": "pending"}' and after ->> 'status' = 'rejected'
    and after ->> 'reason' = 'Blurry proof (sample).'$$, 1,
  'payment reject row: the treasurer, status before and after, and the reason');
reset role;

-- A direct edit and delete by the system (SQL editor / service role) still go through the trigger.
select tests.act_as('') \g /dev/null
update membership.payments set reference_no = 'AUDIT-REF-1B' where id = 'f0000000-0000-4000-8000-000000000004';
select tests.expect_text(tests.last_audit('f0000000-0000-4000-8000-000000000004'),
  'payment.update|system|{"reference_no": "AUDIT-REF-1"}|{"reference_no": "AUDIT-REF-1B"}',
  'a direct payment edit writes one update row with only the changed column');
delete from membership.payments where id = 'f0000000-0000-4000-8000-000000000004';
select tests.expect_count($$select count(*) from tests.audit()
  where target_id = 'f0000000-0000-4000-8000-000000000004' and action = 'payment.delete'
    and before ->> 'status' = 'rejected' and after is null$$, 1,
  'deleting a payment writes one row with the old values');
select tests.expect_count($$select tests.audit_rows('f0000000-0000-4000-8000-000000000004')$$, 4,
  'payment create + reject + edit + delete = exactly 4 rows');

-- Waiving goes through waive_invoice(), which writes its own invoice.waive row: exactly one.
select tests.act_as('b0000000-0000-4000-8000-000000000002') \g /dev/null
set role authenticated;
select tests.expect_ok($$select membership.waive_invoice('f0000000-0000-4000-8000-000000000003', 'Board-approved (sample).')$$,
  'the treasurer waives the invoice with waive_invoice()');
select tests.expect_count($$select tests.audit_rows('f0000000-0000-4000-8000-000000000003')$$, 2,
  'waiving an invoice writes exactly one more row');
select tests.expect_count($$select count(*) from tests.audit()
  where target_id = 'f0000000-0000-4000-8000-000000000003' and action = 'invoice.waive'
    and actor_id = 'b0000000-0000-4000-8000-000000000002'
    and before ->> 'status' = 'open' and after ->> 'status' = 'waived'
    and after ->> 'reason' = 'Board-approved (sample).'$$, 1,
  'invoice waive row: the treasurer, status before and after, and the reason');
reset role;

-- The system (SQL editor / service role) deletes the waived invoice: one delete row.
select tests.act_as('') \g /dev/null
delete from membership.invoices where id = 'f0000000-0000-4000-8000-000000000003';
select tests.expect_count($$select tests.audit_rows('f0000000-0000-4000-8000-000000000003')$$, 3,
  'invoice create + waive + delete = exactly 3 rows');
select tests.expect_count($$select count(*) from tests.audit()
  where target_id = 'f0000000-0000-4000-8000-000000000003' and action = 'invoice.delete'
    and before ->> 'invoice_no' = 'AUD-00001' and before ->> 'status' = 'waived' and after is null$$, 1,
  'invoice delete row: before = the old row');
reset role;

select tests.act_as('b0000000-0000-4000-8000-000000000001') \g /dev/null
set role authenticated;
delete from membership.members where id = 'f0000000-0000-4000-8000-000000000002';
select tests.expect_count($$select count(*) from tests.audit()
  where target_id = 'f0000000-0000-4000-8000-000000000002' and action = 'member.delete'
    and before ->> 'full_name' = 'Audit Sample Renamed' and after is null$$, 1,
  'deleting a member writes one row with the old values');
select tests.expect_count($$select tests.audit_rows('f0000000-0000-4000-8000-000000000002')$$, 3,
  'member create + update + delete = exactly 3 rows');
reset role;

-- =============================================================================================
\echo '== 1d. Officer role: grant, change, remove (owner)'
-- =============================================================================================
select tests.act_as('b0000000-0000-4000-8000-000000000001') \g /dev/null
set role authenticated;
insert into membership.org_roles (id, org_id, profile_id, role)
values ('f0000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001',
        'e0000000-0000-4000-8000-0000000000e5', 'treasurer');
update membership.org_roles set role = 'admin' where id = 'f0000000-0000-4000-8000-000000000005';
select tests.expect_text(tests.last_audit('f0000000-0000-4000-8000-000000000005'),
  'org_role.update|b0000000-0000-4000-8000-000000000001|{"role": "treasurer"}|{"role": "admin"}',
  'changing an officer role: one update row, role before and after');
delete from membership.org_roles where id = 'f0000000-0000-4000-8000-000000000005';
select tests.expect_count($$select count(*) from tests.audit()
  where target_id = 'f0000000-0000-4000-8000-000000000005' and target_table = 'org_roles'$$, 3,
  'grant + change + remove = exactly 3 rows');
select tests.expect_count($$select count(*) from tests.audit()
  where target_id = 'f0000000-0000-4000-8000-000000000005' and action = 'org_role.create'
    and after ->> 'role' = 'treasurer' and after ->> 'profile_id' = 'e0000000-0000-4000-8000-0000000000e5'$$, 1,
  'grant row has the role and the person');
select tests.expect_count($$select count(*) from tests.audit()
  where target_id = 'f0000000-0000-4000-8000-000000000005' and action = 'org_role.delete'
    and before ->> 'role' = 'admin' and after is null$$, 1,
  'remove row has the old role');
reset role;

-- A denied write logs nothing: the org1 treasurer cannot change roles.
select tests.act_as('b0000000-0000-4000-8000-000000000002') \g /dev/null
set role authenticated;
select tests.expect_count($$with u as (update membership.org_roles set role = 'admin'
  where org_id = 'a0000000-0000-4000-8000-000000000001' and profile_id = 'b0000000-0000-4000-8000-000000000002'
  returning 1) select count(*) from u$$, 0, 'treasurer cannot change roles (RLS)');
reset role;
select tests.expect_count($$select count(*) from tests.audit()
  where action = 'org_role.update' and actor_id = 'b0000000-0000-4000-8000-000000000002'$$, 0,
  'a denied write writes no audit row');

-- =============================================================================================
\echo '== 2. Who can read the audit log'
-- =============================================================================================
select tests.act_as('b0000000-0000-4000-8000-000000000001') \g /dev/null
set role authenticated;
select tests.expect_count($$select count(*) from membership.audit_log
  where target_id = 'f0000000-0000-4000-8000-000000000005'$$, 3, 'the owner reads the log of their org');
select tests.expect_count($$select count(*) from membership.audit_log
  where org_id = 'a0000000-0000-4000-8000-000000000002'$$, 0, 'the owner reads nothing of another org');
select tests.expect_text(
  (select string_agg(action, ',' order by created_at desc, id desc)
   from membership.list_audit_log('a0000000-0000-4000-8000-000000000001', 3)),
  'org_role.delete,org_role.update,org_role.create',
  'list_audit_log: newest first');
select tests.expect_text(
  (select actor_name || '|' || actor_email || '|' || target_label || '|' || (before ->> 'role')
   from membership.list_audit_log('a0000000-0000-4000-8000-000000000001', 1)),
  'Olivia Sample|alumni.owner@example.com|audit.officer@example.com|admin',
  'list_audit_log: who (name and email), what (target label) and before values');
select tests.expect_text(
  (select string_agg(action, ',' order by created_at desc, id desc)
   from membership.list_audit_log('a0000000-0000-4000-8000-000000000001', 2,
     (select created_at from membership.list_audit_log('a0000000-0000-4000-8000-000000000001', 1)),
     (select id from membership.list_audit_log('a0000000-0000-4000-8000-000000000001', 1)))),
  'org_role.update,org_role.create',
  'list_audit_log: the cursor returns the next older page');
select tests.expect_count($$select count(*) from membership.list_audit_log('a0000000-0000-4000-8000-000000000001', 50)
  where target_id = 'f0000000-0000-4000-8000-000000000002' and target_label = 'Audit Sample Renamed'$$, 3,
  'a deleted member is still labelled from its old values');
select tests.expect_error($$select * from membership.list_audit_log('a0000000-0000-4000-8000-000000000002')$$,
  '42501', 'the owner cannot list another org''s log');
reset role;

select tests.act_as('b0000000-0000-4000-8000-000000000004') \g /dev/null -- admin of org2
set role authenticated;
select tests.expect_count($$select count(*) from membership.audit_log$$, 0, 'an admin reads no audit rows');
select tests.expect_error($$select * from membership.list_audit_log('a0000000-0000-4000-8000-000000000002')$$,
  '42501', 'an admin cannot list the log');
reset role;

select tests.act_as('b0000000-0000-4000-8000-000000000002') \g /dev/null -- treasurer of org1
set role authenticated;
select tests.expect_count($$select count(*) from membership.audit_log$$, 0, 'a treasurer reads no audit rows');
select tests.expect_error($$select * from membership.list_audit_log('a0000000-0000-4000-8000-000000000001')$$,
  '42501', 'a treasurer cannot list the log');
reset role;

select tests.act_as('b0000000-0000-4000-8000-000000000005') \g /dev/null -- member of org1
set role authenticated;
select tests.expect_count($$select count(*) from membership.audit_log$$, 0, 'a member reads no audit rows');
select tests.expect_error($$select * from membership.list_audit_log('a0000000-0000-4000-8000-000000000001')$$,
  '42501', 'a member cannot list the log');
reset role;

select tests.act_as('') \g /dev/null
set role anon;
select tests.expect_error($$select count(*) from membership.audit_log$$, '42501', 'anon cannot read audit_log');
select tests.expect_error($$select * from membership.list_audit_log('a0000000-0000-4000-8000-000000000001')$$,
  '42501', 'anon cannot call list_audit_log');
reset role;

select tests.act_as('e0000000-0000-4000-8000-0000000000e7') \g /dev/null -- platform admin
set role authenticated;
select tests.expect_count($$select count(*) from membership.list_audit_log('a0000000-0000-4000-8000-000000000001', 3)$$,
  3, 'a platform admin can read (support, read-only)');
reset role;

-- =============================================================================================
\echo '== 3. Nobody can edit or delete audit rows'
-- =============================================================================================
select tests.act_as('b0000000-0000-4000-8000-000000000001') \g /dev/null
set role authenticated;
select tests.expect_error($$update membership.audit_log set after = '{}' where target_id = 'f0000000-0000-4000-8000-000000000005'$$,
  '42501', 'the owner cannot edit an audit row');
select tests.expect_error($$delete from membership.audit_log where target_id = 'f0000000-0000-4000-8000-000000000005'$$,
  '42501', 'the owner cannot delete an audit row');
reset role;

set role service_role;
select tests.expect_error($$update membership.audit_log set action = 'tampered'$$, '42501', 'the service role cannot edit audit rows');
select tests.expect_error($$delete from membership.audit_log$$, '42501', 'the service role cannot delete audit rows');
reset role;

-- The table owner / superuser (migrations, SQL editor) is stopped by the trigger.
select tests.expect_error($$update membership.audit_log set action = 'tampered'$$, '42501', 'even the table owner cannot edit audit rows');
select tests.expect_error($$update membership.audit_log set actor_id = null where actor_id is not null$$, '42501',
  'even the table owner cannot clear an actor directly');
select tests.expect_error($$delete from membership.audit_log$$, '42501', 'even the table owner cannot delete audit rows');
select tests.expect_error($$truncate membership.audit_log$$, '42501', 'even the table owner cannot truncate the log');

-- Foreign key actions still work.
select tests.act_as('') \g /dev/null
delete from auth.users where id = 'b0000000-0000-4000-8000-000000000002'; -- org1 treasurer leaves
select tests.expect_count($$select count(*) from membership.audit_log
  where target_id = 'f0000000-0000-4000-8000-000000000003' and actor_id is null$$, 3,
  'deleting a user keeps their audit rows with actor_id null');
select tests.expect_count($$select count(*) from membership.audit_log
  where target_id = 'f0000000-0000-4000-8000-000000000003' and action = 'invoice.waive'
    and before ->> 'status' = 'open' and after ->> 'reason' = 'Board-approved (sample).'$$, 1,
  '... and does not change anything else on them');

select tests.expect_ok($$delete from membership.organizations where id = 'a0000000-0000-4000-8000-000000000002'$$,
  'deleting a whole organization still works');
select tests.expect_count($$select count(*) from membership.audit_log where org_id = 'a0000000-0000-4000-8000-000000000002'$$, 0,
  'its audit log is deleted with it');

rollback;
