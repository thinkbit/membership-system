-- Bulk FAKE members for checking that the members table stays fast (MEM-05-1): adds 1,200 members
-- to "Sample Alumni Association" (org a..01), for about 1,235 in that org. Runs after seed.sql on
-- `npm run db:reset` (see supabase/config.jsonc "sql_paths"). Local only; never run in production.
--
-- FAKE DATA ONLY (RA 10173): invented names, @example.com emails, made-up member numbers
-- SAA-01001 .. SAA-02200 (seed.sql uses SAA-00001 .. SAA-00035, so they never collide).

with
first_names as (
  select array['Ana', 'Ben', 'Carla', 'Dario', 'Elena', 'Felix', 'Gina', 'Hugo', 'Isa', 'Jun',
               'Kara', 'Leo', 'Mara', 'Nico', 'Olga', 'Paolo', 'Quin', 'Rosa', 'Sam', 'Tina',
               'Ursula', 'Vito', 'Wena', 'Xian', 'Yna', 'Zeke', 'Bea', 'Cholo', 'Dina', 'Enzo'] as v
),
last_names as (
  select array['Sample', 'Placeholder', 'Testcase', 'Demo', 'Fakename', 'Example', 'Mockdata',
               'Dummy', 'Fixture', 'Stub', 'Specimen', 'Prototype'] as v
),
gen as (
  select
    n,
    case
      when n % 20 < 14 then 'active'
      when n % 20 < 16 then 'grace'
      when n % 20 < 18 then 'lapsed'
      when n % 20 = 18 then 'suspended'
      else 'archived'
    end as status,
    (array['c0000000-0000-4000-8000-000000000011', 'c0000000-0000-4000-8000-000000000012',
           'c0000000-0000-4000-8000-000000000011', 'c0000000-0000-4000-8000-000000000013',
           'c0000000-0000-4000-8000-000000000014'])[1 + n % 5]::uuid as level_id
  from generate_series(1001, 2200) as n
),
named as (
  select
    g.*,
    (select v from first_names)[1 + g.n % 30] as first_name,
    (select v from last_names)[1 + (g.n / 30) % 12] as last_name
  from gen g
)
insert into membership.members (
  org_id, email, full_name, member_no, level_id, status, joined_on, expires_on,
  directory_opt_in, batch, custom, consent_at
)
select
  'a0000000-0000-4000-8000-000000000001',
  lower(m.first_name || '.' || m.last_name || '.' || m.n) || '@example.com',
  m.first_name || ' ' || m.last_name,
  'SAA-' || lpad(m.n::text, 5, '0'),
  m.level_id,
  m.status,
  current_date - (400 + (m.n % 900)),
  case
    when m.level_id = 'c0000000-0000-4000-8000-000000000014' then null -- lifetime never expires
    when m.status = 'active' then current_date + 1 + (m.n * 7) % 360
    when m.status = 'grace' then current_date - (1 + m.n % 25)
    when m.status = 'lapsed' then current_date - (40 + m.n % 200)
    when m.status = 'suspended' then current_date + 60
    else current_date - 300
  end,
  m.status = 'active' and m.n % 3 <> 0,
  (1980 + m.n % 45)::text,
  '{}'::jsonb,
  now() - make_interval(days => (m.n % 365)::int)
from named m;

-- Keep next_number() ahead of the numbers used above.
update membership.org_counters c
set value = greatest(c.value, 2200)
where c.org_id = 'a0000000-0000-4000-8000-000000000001' and c.name = 'member_no';
