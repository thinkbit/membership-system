-- Checks for MEM-03-5 (membership levels: Stretch): pro-rated first-year dues
-- (migration 20261214051528_prorated_first_year_dues.sql).
--   * membership.first_year_dues_centavos(): join dates 1 January, 1 July, 31 December and
--     29 February for calendar- and anniversary-year orgs; monthly and lifetime levels are never
--     pro-rated; amounts are whole centavos rounded to the nearest centavo, halves up; large dues
--     do not overflow; bad input is refused
--   * approving an application bills the pro-rated amount in a calendar-year org (invoice and
--     approval email) and the full yearly dues in an anniversary-year org
--   * the public view exposes membership_year (and nothing new that is private); anon cannot call
--     the function directly
-- The same cases are checked in TypeScript by src/lib/domain/first-year-dues.test.ts.
-- Run with: bash supabase/tests/run.sh prorated_first_year_dues (local throwaway Postgres only).
-- Runs in one transaction and rolls back.
--
-- Org A = sample-alumni (a..01, calendar year): auto Regular c..11 (₱500/year).
-- Org B = sample-cycling (a..02, anniversary year): auto Annual Rider c..22 (₱1,500/year).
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

create function tests.expect_eq(actual bigint, expected bigint, label text) returns text
language plpgsql as $$
begin
  if actual is distinct from expected then
    raise exception 'FAIL: % -> got %, expected %', label, actual, expected;
  end if;
  return 'PASS: ' || label || ' (' || actual || ')';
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

-- ---------------------------------------------------------------------------------------------
-- 1. The maths: calendar-year org, yearly ₱1,200.00 level
-- ---------------------------------------------------------------------------------------------
select tests.expect_eq(membership.first_year_dues_centavos(120000, 'year', 'calendar', '2026-01-01'), 120000,
  'calendar, 1 January: full ₱1,200.00 (12 of 12 months)');
select tests.expect_eq(membership.first_year_dues_centavos(120000, 'year', 'calendar', '2026-07-01'), 60000,
  'calendar, 1 July: ₱600.00 (6 of 12 months)');
select tests.expect_eq(membership.first_year_dues_centavos(120000, 'year', 'calendar', '2026-07-31'), 60000,
  'calendar, 31 July: still ₱600.00 (the join month counts whole)');
select tests.expect_eq(membership.first_year_dues_centavos(120000, 'year', 'calendar', '2026-12-31'), 10000,
  'calendar, 31 December: ₱100.00 (1 of 12 months)');
select tests.expect_eq(membership.first_year_dues_centavos(120000, 'year', 'calendar', '2028-02-29'), 110000,
  'calendar, 29 February: ₱1,100.00 (11 of 12 months)');

-- ---------------------------------------------------------------------------------------------
-- 2. Anniversary-year org: always the full yearly dues
-- ---------------------------------------------------------------------------------------------
select tests.expect_eq(membership.first_year_dues_centavos(120000, 'year', 'anniversary', '2026-01-01'), 120000,
  'anniversary, 1 January: full dues');
select tests.expect_eq(membership.first_year_dues_centavos(120000, 'year', 'anniversary', '2026-07-01'), 120000,
  'anniversary, 1 July: full dues');
select tests.expect_eq(membership.first_year_dues_centavos(120000, 'year', 'anniversary', '2026-12-31'), 120000,
  'anniversary, 31 December: full dues');
select tests.expect_eq(membership.first_year_dues_centavos(120000, 'year', 'anniversary', '2028-02-29'), 120000,
  'anniversary, 29 February: full dues');

-- ---------------------------------------------------------------------------------------------
-- 3. Monthly and lifetime levels are never pro-rated (either setting, any date)
-- ---------------------------------------------------------------------------------------------
select tests.expect_count($$select count(*)
  from unnest(array['calendar', 'anniversary']) y,
       unnest(array['2026-01-01', '2026-07-01', '2026-12-31', '2028-02-29']::date[]) d
  where membership.first_year_dues_centavos(15000, 'month', y, d) = 15000
    and membership.first_year_dues_centavos(500000, 'lifetime', y, d) = 500000$$,
  8, 'monthly and lifetime: full dues for every date and setting');

-- ---------------------------------------------------------------------------------------------
-- 4. Rounding: whole centavos, nearest, halves up; the same as numeric round() every time
-- ---------------------------------------------------------------------------------------------
select tests.expect_eq(membership.first_year_dues_centavos(150050, 'year', 'calendar', '2028-02-29'), 137546,
  '₱1,500.50 x 11/12 = ₱1,375.4583 -> ₱1,375.46');
select tests.expect_eq(membership.first_year_dues_centavos(99999, 'year', 'calendar', '2026-12-31'), 8333,
  '₱999.99 x 1/12 = ₱83.3325 -> ₱83.33');
select tests.expect_eq(membership.first_year_dues_centavos(18, 'year', 'calendar', '2026-12-31'), 2,
  '18 centavos x 1/12 = 1.5 -> 2 (half up)');
select tests.expect_eq(membership.first_year_dues_centavos(1, 'year', 'calendar', '2026-07-01'), 1,
  '1 centavo x 6/12 = 0.5 -> 1 (half up)');
select tests.expect_count($$select count(*)
  from unnest(array[0, 1, 7, 99, 100, 12345, 120000, 150050, 999999, 1000000000]) dues,
       generate_series(1, 12) m
  where membership.first_year_dues_centavos(dues, 'year', 'calendar', make_date(2026, m, 15))
        is distinct from round(dues::numeric * (13 - m) / 12)::integer$$,
  0, 'matches round(dues x months / 12) for every month and a spread of amounts');
select tests.expect_eq(membership.first_year_dues_centavos(1000000000, 'year', 'calendar', '2026-02-01'), 916666667,
  'the largest allowed dues (₱10,000,000.00) do not overflow');
select tests.expect_error($$select membership.first_year_dues_centavos(-1, 'year', 'calendar', '2026-07-01')$$, '22023',
  'negative dues are refused');
select tests.expect_error($$select membership.first_year_dues_centavos(100, 'year', 'calendar', null)$$, '22023',
  'a missing join date is refused');

-- ---------------------------------------------------------------------------------------------
-- 5. Approving an application bills the first-year amount (auto-approve path; today in Manila)
-- ---------------------------------------------------------------------------------------------
insert into membership.applications (org_id, applicant_name, applicant_email, level_id, consent_at, privacy_notice_version)
values
  ('a0000000-0000-4000-8000-000000000001', 'Calendar Joiner', 'calendar.joiner@example.com',
   'c0000000-0000-4000-8000-000000000011', now(), '2026-12-v1'),
  ('a0000000-0000-4000-8000-000000000002', 'Anniversary Joiner', 'anniversary.joiner@example.com',
   'c0000000-0000-4000-8000-000000000022', now(), '2026-12-v1');

select tests.expect_count($$select count(*) from membership.invoices i join membership.members m on m.id = i.member_id
  where m.email = 'calendar.joiner@example.com' and i.status = 'open'
    and i.amount_centavos = round(50000::numeric * (13 - extract(month from (now() at time zone 'Asia/Manila'))) / 12)::integer
    and i.period_start = (now() at time zone 'Asia/Manila')::date
    and i.period_end = make_date(extract(year from (now() at time zone 'Asia/Manila'))::int, 12, 31)$$,
  1, 'calendar-year org: the first invoice is the ₱500.00 dues pro-rated to 31 December');
select tests.expect_count($$select count(*) from membership.outbox o
  where o.to_email = 'calendar.joiner@example.com' and o.template = 'application.approved'
    and (o.payload ->> 'amount_centavos')::int = (select i.amount_centavos from membership.invoices i
      join membership.members m on m.id = i.member_id where m.email = 'calendar.joiner@example.com')$$,
  1, 'calendar-year org: the approval email states the same pro-rated amount');
select tests.expect_count($$select count(*) from membership.invoices i join membership.members m on m.id = i.member_id
  where m.email = 'anniversary.joiner@example.com' and i.status = 'open' and i.amount_centavos = 150000
    and i.period_start = (now() at time zone 'Asia/Manila')::date
    and i.period_end = ((now() at time zone 'Asia/Manila')::date + interval '1 year' - interval '1 day')::date$$,
  1, 'anniversary-year org: full ₱1,500.00 for one year from the join date');
select tests.expect_count($$select count(*) from membership.outbox o
  where o.to_email = 'anniversary.joiner@example.com' and (o.payload ->> 'amount_centavos')::int = 150000$$,
  1, 'anniversary-year org: the approval email states the full dues');

-- ---------------------------------------------------------------------------------------------
-- 6. Access: the public view and the function
-- ---------------------------------------------------------------------------------------------
set local role anon;
select tests.expect_count($$select count(*) from membership.public_organizations
  where (slug = 'sample-alumni' and membership_year = 'calendar')
     or (slug = 'sample-cycling' and membership_year = 'anniversary')$$,
  2, 'anon reads each org''s membership year from public_organizations');
reset role;
select tests.expect_count($$select count(*) from information_schema.columns
  where table_schema = 'membership' and table_name = 'public_organizations'$$,
  7, 'public_organizations has exactly its 6 earlier columns plus membership_year');
select tests.expect_count($$select count(*) where not has_function_privilege('anon',
  'membership.first_year_dues_centavos(integer, text, text, date)', 'execute')$$,
  1, 'anon cannot call first_year_dues_centavos() directly');

rollback;
