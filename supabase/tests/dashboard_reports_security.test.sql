-- Checks for MEM-10-3 (Reports & dashboard: Test): tenant isolation and read-only access of the
-- officer dashboard's data.
--   1. An Org A officer's report queries return no Org B rows: direct reads of the tables behind
--      the dashboard return nothing of Org B, and Org A's reports (KPI dues sums, member flow,
--      retention, dues ageing) do not change when Org B gets lapses, overdue invoices and
--      confirmed payments.
--   2. A crafted org id (another org, a random uuid, null) is refused with 42501 (HTTP 403 through
--      the API) by every report function, for owners and treasurers alike.
--   3. A platform admin can read every dashboard figure of both orgs but cannot change anything:
--      inserts are refused, updates and deletes touch no row, the write RPCs refuse, and the report
--      functions themselves are read-only (STABLE, SECURITY INVOKER).
--   4. Members and anon get 42501 from every report function.
--
-- Run with `bash supabase/tests/run.sh dashboard_reports_security` on a LOCAL throwaway Postgres 16.
-- Runs in one transaction and rolls back. Org A = seed "Sample Alumni Association" (a..01, owner
-- b..01, treasurer b..02, member b..05); Org B = seed "Sample Cycling Club" (a..02, owner b..03,
-- admin b..04, member b..06). Platform admin: a new fake user b..99 with no org role or membership.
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

create function tests.expect_text(stmt text, expected text, label text) returns text
language plpgsql as $$
declare
  v text;
begin
  execute stmt into v;
  if v is distinct from expected then
    raise exception 'FAIL: % -> got %, expected %', label, v, expected;
  end if;
  return 'PASS: ' || label || ' (' || v || ')';
end;
$$;

-- Runs a write as the current role and returns how many rows it changed (RLS applies: invoker).
create function tests.rows_changed(stmt text) returns integer
language plpgsql as $$
declare
  n integer;
begin
  execute stmt;
  get diagnostics n = row_count;
  return n;
end;
$$;

create function tests.expect_no_change(stmt text, label text) returns text
language plpgsql as $$
declare
  n integer;
begin
  begin
    n := tests.rows_changed(stmt);
  exception when others then
    -- Refused outright (RLS check, trigger or privilege) is also "no change".
    return 'PASS: ' || label || ' (refused ' || sqlstate || ')';
  end;
  if n <> 0 then
    raise exception 'FAIL: % -> changed % rows', label, n;
  end if;
  return 'PASS: ' || label || ' (0 rows)';
end;
$$;

grant execute on all functions in schema tests to anon, authenticated;

-- Everything an officer sees on the dashboard for one org, as one line of text.
create function tests.dashboard_snapshot(org uuid) returns text
language sql as $$
  select concat_ws(' | ',
    'members ' || (select count(*) from membership.members m where m.org_id = org),
    'month ' || membership.dues_collected_centavos(org,
       (date_trunc('month', now() at time zone 'Asia/Manila') at time zone 'Asia/Manila'),
       ((date_trunc('month', now() at time zone 'Asia/Manila') + interval '1 month') at time zone 'Asia/Manila')),
    'year ' || membership.dues_collected_centavos(org,
       (date_trunc('year', now() at time zone 'Asia/Manila') at time zone 'Asia/Manila'),
       ((date_trunc('year', now() at time zone 'Asia/Manila') + interval '1 year') at time zone 'Asia/Manila')),
    'flow ' || (select string_agg(new_members || '/' || lapsed_members, ',' order by month)
                from membership.dashboard_member_flow(org)),
    'retention ' || (select renewed_members || '/' || due_members from membership.dashboard_retention(org)),
    'ageing ' || (select string_agg(bucket || ':' || invoice_count || ':' || total_centavos, ',')
                  from membership.dashboard_dues_ageing(org))
  );
$$;
grant execute on function tests.dashboard_snapshot(uuid) to authenticated;

-- A platform admin with no org role and no membership.
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values ('00000000-0000-0000-0000-000000000000', 'b0000000-0000-4000-8000-000000000099', 'authenticated',
  'authenticated', 'reports.platform.admin@example.com', '', now(), '{}'::jsonb,
  '{"full_name": "Pia Platform"}'::jsonb, now(), now());
insert into membership.user_roles (user_id, role) values ('b0000000-0000-4000-8000-000000000099', 'admin');

-- Org A's dashboard before Org B changes, as Org A's owner.
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
set role authenticated;
create temp table snap_a as select tests.dashboard_snapshot('a0000000-0000-4000-8000-000000000001') as before;
reset role;
-- And Org B's, as Org B's owner.
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000003', false) \g /dev/null
set role authenticated;
create temp table snap_b_before as select tests.dashboard_snapshot('a0000000-0000-4000-8000-000000000002') as before;
reset role;

-- The same figures as a plain superuser count of Org A rows only.
create temp table plain_a as
select
  (select count(*) from membership.members where org_id = 'a0000000-0000-4000-8000-000000000001') as members,
  (select string_agg(b.bucket || ':' || coalesce(o.n, 0) || ':' || coalesce(o.c, 0), ',' order by b.sort)
   from (values ('0-30', 1), ('31-60', 2), ('over-60', 3)) b (bucket, sort)
   left join (
     select case when (now() at time zone 'Asia/Manila')::date - due_on <= 30 then '0-30'
                 when (now() at time zone 'Asia/Manila')::date - due_on <= 60 then '31-60'
                 else 'over-60' end as bucket, count(*) as n, sum(amount_centavos) as c
     from membership.invoices
     where org_id = 'a0000000-0000-4000-8000-000000000001' and status = 'open'
       and due_on < (now() at time zone 'Asia/Manila')::date
     group by 1
   ) o on o.bucket = b.bucket) as ageing;
grant select on plain_a to authenticated;

-- Org B gets activity in every report: a new member today, a lapse today, overdue invoices in all
-- three buckets, a confirmed payment today and a renewal.
insert into membership.members (id, org_id, email, full_name, member_no, level_id, status, joined_on, expires_on)
select 'd0000000-0000-4000-8000-0000000000b1', 'a0000000-0000-4000-8000-000000000002',
       'reports.security.b1@example.com', 'Bea Isolation', 'B-SEC-1', l.id, 'active',
       (now() at time zone 'Asia/Manila')::date, (now() at time zone 'Asia/Manila')::date + 364
from membership.membership_levels l
where l.org_id = 'a0000000-0000-4000-8000-000000000002' and l.period = 'year'
order by l.sort_order limit 1;
insert into membership.members (id, org_id, email, full_name, member_no, level_id, status, joined_on, expires_on)
select 'd0000000-0000-4000-8000-0000000000b2', 'a0000000-0000-4000-8000-000000000002',
       'reports.security.b2@example.com', 'Bruno Isolation', 'B-SEC-2', l.id, 'grace',
       date '2020-01-01', (now() at time zone 'Asia/Manila')::date - 40
from membership.membership_levels l
where l.org_id = 'a0000000-0000-4000-8000-000000000002' and l.period = 'year'
order by l.sort_order limit 1;
update membership.members set status = 'lapsed' where id = 'd0000000-0000-4000-8000-0000000000b2';
insert into membership.invoices (org_id, member_id, invoice_no, amount_centavos, due_on, period_start, period_end, status)
select 'a0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-0000000000b2', 'INV-SEC-' || d, 99900 + d,
       (now() at time zone 'Asia/Manila')::date - d,
       (now() at time zone 'Asia/Manila')::date - 400 - d, (now() at time zone 'Asia/Manila')::date - 40 - d, 'open'
from (values (5), (45), (90)) x (d);
insert into membership.invoices (id, org_id, member_id, invoice_no, amount_centavos, due_on, period_start, period_end, status)
values ('e0000000-0000-4000-8000-0000000000b1', 'a0000000-0000-4000-8000-000000000002',
        'd0000000-0000-4000-8000-0000000000b1', 'INV-SEC-PAID', 123400,
        (now() at time zone 'Asia/Manila')::date, (now() at time zone 'Asia/Manila')::date,
        (now() at time zone 'Asia/Manila')::date + 364, 'open');
insert into membership.payments (org_id, invoice_id, amount_centavos, method, reference_no, status, created_at)
values ('a0000000-0000-4000-8000-000000000002', 'e0000000-0000-4000-8000-0000000000b1', 123400, 'cash',
        'SEC-B-0001', 'pending', now());
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000003', false) \g /dev/null
set role authenticated;
select membership.confirm_payment(p.id) from membership.payments p where p.reference_no = 'SEC-B-0001' \g /dev/null
reset role;

\echo '== 1. Org A officers: no Org B rows, and Org B activity does not move Org A figures'
select tests.expect_text($$select count(*)::text from membership.payments
  where org_id = 'a0000000-0000-4000-8000-000000000002' and status = 'confirmed' and reference_no = 'SEC-B-0001'$$,
  '1', 'setup: Org B has a confirmed payment today (superuser view)');

select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
set role authenticated;
select tests.expect_text($$select (select before from snap_a) = tests.dashboard_snapshot('a0000000-0000-4000-8000-000000000001')$$,
  'true', 'Org A owner: every dashboard figure is unchanged after Org B activity');
select tests.expect_text($$select tests.dashboard_snapshot('a0000000-0000-4000-8000-000000000001') like
  '%members ' || (select members from plain_a) || ' |%ageing ' || (select ageing from plain_a)$$,
  'true', 'Org A owner: member count and ageing equal a plain count of Org A rows only');
select tests.expect_text($$select
  (select count(*) from membership.members where org_id = 'a0000000-0000-4000-8000-000000000002') +
  (select count(*) from membership.invoices where org_id = 'a0000000-0000-4000-8000-000000000002') +
  (select count(*) from membership.payments where org_id = 'a0000000-0000-4000-8000-000000000002') +
  (select count(*) from membership.receipts where org_id = 'a0000000-0000-4000-8000-000000000002') +
  (select count(*) from membership.member_status_history where org_id = 'a0000000-0000-4000-8000-000000000002')$$,
  '0', 'Org A owner: direct reads of Org B members, invoices, payments, receipts, history return no rows');
select tests.expect_text($$select count(*)::text from membership.members where email like 'reports.security.%'$$,
  '0', 'Org A owner: Org B members are not found by email either');
reset role;

select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
set role authenticated;
select tests.expect_text($$select (select before from snap_a) = tests.dashboard_snapshot('a0000000-0000-4000-8000-000000000001')$$,
  'true', 'Org A treasurer: same figures as the owner, Org B not mixed in');
select tests.expect_text($$select
  (select count(*) from membership.invoices where org_id = 'a0000000-0000-4000-8000-000000000002') +
  (select count(*) from membership.payments where org_id = 'a0000000-0000-4000-8000-000000000002')$$,
  '0', 'Org A treasurer: no Org B invoices or payments');
reset role;

\echo '== 2. Crafted org ids are refused by every report function'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000001', false) \g /dev/null
set role authenticated;
select tests.expect_error(format('select * from membership.%s(%L)', f, o), '42501',
         'Org A owner: ' || f || '(' || coalesce(label, 'null') || ')')
from (values ('dashboard_member_flow'), ('dashboard_retention'), ('dashboard_dues_ageing')) fn (f)
cross join (values ('a0000000-0000-4000-8000-000000000002', 'Org B'),
                   ('f0000000-0000-4000-8000-00000000dead', 'random uuid'),
                   (null, null)) org (o, label);
select tests.expect_error($$select membership.dues_collected_centavos('a0000000-0000-4000-8000-000000000002',
  now() - interval '1 month', now())$$, '42501', 'Org A owner: dues_collected_centavos(Org B)');
select tests.expect_error($$select membership.dues_collected_centavos(null, now() - interval '1 month', now())$$,
  '42501', 'Org A owner: dues_collected_centavos(null)');
select tests.expect_error($$select * from membership.dashboard_dues_ageing('a0000000-0000-4000-8000-000000000002', '2026-01-01')$$,
  '42501', 'Org A owner: an as_of does not open Org B either');
reset role;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000002', false) \g /dev/null
set role authenticated;
select tests.expect_error(format('select * from membership.%s(%L)', f, 'a0000000-0000-4000-8000-000000000002'), '42501',
         'Org A treasurer: ' || f || '(Org B)')
from (values ('dashboard_member_flow'), ('dashboard_retention'), ('dashboard_dues_ageing')) fn (f);
reset role;

\echo '== 3. Platform admin: reads every figure, changes nothing'
-- Fingerprint of every Org A row the dashboard counts (superuser), to prove nothing changes.
create function tests.org_fingerprint(org uuid) returns text
language sql as $$
  select md5(concat_ws('#',
    (select string_agg(t::text, '|' order by t.id) from membership.organizations t where t.id = org),
    (select string_agg(t::text, '|' order by t.id) from membership.members t where t.org_id = org),
    (select string_agg(t::text, '|' order by t.id) from membership.member_status_history t where t.org_id = org),
    (select string_agg(t::text, '|' order by t.id) from membership.invoices t where t.org_id = org),
    (select string_agg(t::text, '|' order by t.id) from membership.payments t where t.org_id = org),
    (select string_agg(t::text, '|' order by t.id) from membership.receipts t where t.org_id = org)));
$$;
create temp table fp_a as select tests.org_fingerprint('a0000000-0000-4000-8000-000000000001') as fingerprint;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000099', false) \g /dev/null
set role authenticated;
select tests.expect_text($$select tests.dashboard_snapshot('a0000000-0000-4000-8000-000000000001') = (select before from snap_a)$$,
  'true', 'platform admin: Org A dashboard, same figures as its owner');
reset role;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000003', false) \g /dev/null
set role authenticated;
create temp table snap_b as select tests.dashboard_snapshot('a0000000-0000-4000-8000-000000000002') as owner_view;
reset role;
grant select on snap_b to authenticated;
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000099', false) \g /dev/null
set role authenticated;
select tests.expect_text($$select tests.dashboard_snapshot('a0000000-0000-4000-8000-000000000002') = (select owner_view from snap_b)$$,
  'true', 'platform admin: Org B dashboard, same figures as its owner');
select tests.expect_text($$select (substring((select owner_view from snap_b) from 'month (\d+) ')::bigint
  - substring((select before from snap_b_before) from 'month (\d+) ')::bigint)::text$$,
  '123400', 'Org B dues collected this month rose by the ₱1,234.00 confirmed today (Org A did not, check 1)');

-- Writes on every table behind the dashboard.
select tests.expect_error($$insert into membership.members (org_id, email, full_name, status)
  values ('a0000000-0000-4000-8000-000000000001', 'reports.pa.insert@example.com', 'Should Fail', 'applied')$$,
  '42501', 'platform admin: insert member refused');
select tests.expect_error($$insert into membership.invoices (org_id, member_id, invoice_no, amount_centavos, due_on)
  select org_id, id, 'INV-PA-1', 100, current_date from membership.members
  where org_id = 'a0000000-0000-4000-8000-000000000001' limit 1$$,
  '42501', 'platform admin: insert invoice refused');
select tests.expect_error($$insert into membership.payments (org_id, invoice_id, amount_centavos, method, status)
  select org_id, id, 100, 'cash', 'confirmed' from membership.invoices
  where org_id = 'a0000000-0000-4000-8000-000000000001' and status = 'open' limit 1$$,
  '42501', 'platform admin: insert confirmed payment refused');
select tests.expect_error($$insert into membership.member_status_history (org_id, member_id, from_status, to_status)
  select org_id, id, 'grace', 'lapsed' from membership.members
  where org_id = 'a0000000-0000-4000-8000-000000000001' limit 1$$,
  '42501', 'platform admin: insert status history refused');
select tests.expect_no_change($$update membership.members set full_name = 'Changed' where org_id = 'a0000000-0000-4000-8000-000000000001'$$,
  'platform admin: update members');
select tests.expect_no_change($$update membership.invoices set amount_centavos = 1 where org_id = 'a0000000-0000-4000-8000-000000000001'$$,
  'platform admin: update invoices');
select tests.expect_no_change($$update membership.payments set amount_centavos = 1 where org_id = 'a0000000-0000-4000-8000-000000000001'$$,
  'platform admin: update payments');
select tests.expect_no_change($$update membership.organizations set name = 'Changed' where id = 'a0000000-0000-4000-8000-000000000001'$$,
  'platform admin: update organization');
select tests.expect_no_change($$delete from membership.payments where org_id = 'a0000000-0000-4000-8000-000000000001'$$,
  'platform admin: delete payments');
select tests.expect_no_change($$delete from membership.invoices where org_id = 'a0000000-0000-4000-8000-000000000001'$$,
  'platform admin: delete invoices');
select tests.expect_no_change($$delete from membership.members where org_id = 'a0000000-0000-4000-8000-000000000001'$$,
  'platform admin: delete members');
select tests.expect_no_change($$delete from membership.member_status_history where org_id = 'a0000000-0000-4000-8000-000000000001'$$,
  'platform admin: delete status history');

-- The write RPCs behind the dashboard's numbers.
select tests.expect_no_change(format('select membership.confirm_payment(%L)', p.id), 'platform admin: confirm_payment')
from membership.payments p where p.org_id = 'a0000000-0000-4000-8000-000000000001' and p.status = 'pending' limit 1;
select tests.expect_no_change(format('select membership.waive_invoice(%L, %L)', i.id, 'platform admin test'), 'platform admin: waive_invoice')
from membership.invoices i where i.org_id = 'a0000000-0000-4000-8000-000000000001' and i.status = 'open' limit 1;
select tests.expect_no_change(format('select membership.change_member_status(%L, %L, %L)', m.id, 'suspended', 'platform admin test'),
  'platform admin: change_member_status')
from membership.members m where m.org_id = 'a0000000-0000-4000-8000-000000000001' and m.status = 'active' limit 1;
reset role;

-- Nothing in Org A changed (superuser view): the same rows, byte for byte.
select tests.expect_text($$select (select fingerprint from fp_a) = tests.org_fingerprint('a0000000-0000-4000-8000-000000000001')$$,
  'true', 'superuser: Org A organization, members, status history, invoices, payments and receipts unchanged');

-- The report functions cannot write: STABLE (Postgres refuses writes inside them) and invoker rights.
select tests.expect_text($$select string_agg(p.proname || ':' || p.provolatile::text || ':' || p.prosecdef::text, ' ' order by p.proname)
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'membership'
    and p.proname in ('dashboard_member_flow', 'dashboard_retention', 'dashboard_dues_ageing', 'dashboard_assert_viewer', 'dues_collected_centavos')$$,
  'dashboard_assert_viewer:s:false dashboard_dues_ageing:s:false dashboard_member_flow:s:false dashboard_retention:s:false dues_collected_centavos:s:false',
  'report functions are STABLE and SECURITY INVOKER');

\echo '== 4. Members and anon get 42501 from every report function'
select set_config('request.jwt.claim.sub', 'b0000000-0000-4000-8000-000000000005', false) \g /dev/null
set role authenticated;
select tests.expect_error(format('select * from membership.%s(%L)', f, 'a0000000-0000-4000-8000-000000000001'), '42501',
         'Org A member: ' || f || '(own org)')
from (values ('dashboard_member_flow'), ('dashboard_retention'), ('dashboard_dues_ageing')) fn (f);
select tests.expect_error($$select membership.dues_collected_centavos('a0000000-0000-4000-8000-000000000001',
  now() - interval '1 month', now())$$, '42501', 'Org A member: dues_collected_centavos(own org)');
reset role;
set role anon;
select tests.expect_error(format('select * from membership.%s(%L)', f, 'a0000000-0000-4000-8000-000000000001'), '42501',
         'anon: ' || f)
from (values ('dashboard_member_flow'), ('dashboard_retention'), ('dashboard_dues_ageing')) fn (f);
reset role;

rollback;
