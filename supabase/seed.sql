-- Seed data for local development (`npx supabase db reset` runs this after the migrations).
--
-- FAKE DATA ONLY (RA 10173): every name is invented ("<First> Sample", "<First> Placeholder", ...),
-- every email is @example.com, every reference number is made up. Never add real people here.
--
-- Dates are relative to current_date so the data stays "fresh" (expiring soon, in grace, lapsed).
--
-- Fixed ids (handy in tests and SQL editor):
--   orgs    a0000000-0000-4000-8000-00000000000{1,2}
--   users   b0000000-0000-4000-8000-0000000000{01..06}
--   levels  c0000000-0000-4000-8000-0000000000{11..14} (alumni), {21..24} (cycling)
--   fields  d0000000-0000-4000-8000-0000000000{11..13} (alumni), {21..23} (cycling)
--
-- The fake auth users cannot sign in (Google only, no password). To try the app as an officer,
-- sign in with your own account and run:
--   insert into membership.org_roles (org_id, profile_id, role)
--   select 'a0000000-0000-4000-8000-000000000001', id, 'owner' from auth.users where email = '<you>';

-- -------------------------------------------------------------------------------------------
-- Fake auth users (profiles are created by the membership_on_auth_user_created trigger)
-- -------------------------------------------------------------------------------------------
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change
)
select
  '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email, '',
  now(), '{"provider": "google", "providers": ["google"]}'::jsonb,
  jsonb_build_object('full_name', u.full_name), now(), now(), '', '', '', ''
from (values
  ('b0000000-0000-4000-8000-000000000001'::uuid, 'alumni.owner@example.com',     'Olivia Sample'),
  ('b0000000-0000-4000-8000-000000000002'::uuid, 'alumni.treasurer@example.com', 'Tomas Placeholder'),
  ('b0000000-0000-4000-8000-000000000003'::uuid, 'cycling.owner@example.com',    'Carmen Testcase'),
  ('b0000000-0000-4000-8000-000000000004'::uuid, 'cycling.admin@example.com',    'Andres Demo'),
  ('b0000000-0000-4000-8000-000000000005'::uuid, 'alumni.member@example.com',    'Ana Sample'),
  ('b0000000-0000-4000-8000-000000000006'::uuid, 'cycling.member@example.com',   'Ben Fakename')
) as u (id, email, full_name);

-- -------------------------------------------------------------------------------------------
-- Organizations, officers, levels, custom fields
-- -------------------------------------------------------------------------------------------
insert into membership.organizations (id, slug, name, primary_color, settings) values
  ('a0000000-0000-4000-8000-000000000001', 'sample-alumni', 'Sample Alumni Association', '#1d4ed8',
   '{"membership_year": "calendar", "grace_days": 30, "directory_enabled": true, "plan": "free"}'),
  ('a0000000-0000-4000-8000-000000000002', 'sample-cycling', 'Sample Cycling Club', '#16a34a',
   '{"membership_year": "anniversary", "grace_days": 15, "directory_enabled": false, "plan": "free"}');

insert into membership.org_roles (org_id, profile_id, role) values
  ('a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'owner'),
  ('a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002', 'treasurer'),
  ('a0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000003', 'owner'),
  ('a0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000004', 'admin');

insert into membership.membership_levels
  (id, org_id, name, description, dues_centavos, period, approval, max_members, sort_order) values
  ('c0000000-0000-4000-8000-000000000011', 'a0000000-0000-4000-8000-000000000001',
   'Regular', 'Graduates of any batch.', 50000, 'year', 'auto', null, 1),
  ('c0000000-0000-4000-8000-000000000012', 'a0000000-0000-4000-8000-000000000001',
   'Young Alumni', 'Graduated within the last 3 years.', 20000, 'year', 'auto', null, 2),
  ('c0000000-0000-4000-8000-000000000013', 'a0000000-0000-4000-8000-000000000001',
   'Associate', 'Former students and faculty.', 30000, 'year', 'review', null, 3),
  ('c0000000-0000-4000-8000-000000000014', 'a0000000-0000-4000-8000-000000000001',
   'Lifetime', 'One-time dues, never expires.', 500000, 'lifetime', 'review', null, 4),
  ('c0000000-0000-4000-8000-000000000021', 'a0000000-0000-4000-8000-000000000002',
   'Monthly Rider', 'Pay as you ride.', 15000, 'month', 'auto', null, 1),
  ('c0000000-0000-4000-8000-000000000022', 'a0000000-0000-4000-8000-000000000002',
   'Annual Rider', 'Full year, includes club jersey.', 150000, 'year', 'auto', null, 2),
  ('c0000000-0000-4000-8000-000000000023', 'a0000000-0000-4000-8000-000000000002',
   'Junior', 'Riders under 18, free with guardian consent.', 0, 'year', 'review', null, 3),
  ('c0000000-0000-4000-8000-000000000024', 'a0000000-0000-4000-8000-000000000002',
   'Patron', 'Supporters of the club. Limited slots.', 1000000, 'lifetime', 'review', 20, 4);

insert into membership.custom_fields
  (id, org_id, label, field_type, options, required, show_in_directory, sort_order) values
  ('d0000000-0000-4000-8000-000000000011', 'a0000000-0000-4000-8000-000000000001',
   'Course / Degree', 'text', '[]', true, true, 1),
  ('d0000000-0000-4000-8000-000000000012', 'a0000000-0000-4000-8000-000000000001',
   'Shirt size', 'choice', '["XS", "S", "M", "L", "XL"]', false, false, 2),
  ('d0000000-0000-4000-8000-000000000013', 'a0000000-0000-4000-8000-000000000001',
   'Diploma copy', 'file', '[]', false, false, 3),
  ('d0000000-0000-4000-8000-000000000021', 'a0000000-0000-4000-8000-000000000002',
   'Bike type', 'choice', '["Road", "Mountain", "Gravel", "Folding"]', true, true, 1),
  ('d0000000-0000-4000-8000-000000000022', 'a0000000-0000-4000-8000-000000000002',
   'Emergency contact name', 'text', '[]', true, false, 2),
  ('d0000000-0000-4000-8000-000000000023', 'a0000000-0000-4000-8000-000000000002',
   'Waiver signed on', 'date', '[]', true, false, 3);

-- -------------------------------------------------------------------------------------------
-- Members: 35 alumni + 25 cycling = 60, across all statuses.
-- Names are "<first> <obviously fake surname>"; emails are <first>.<surname>.<n>@example.com.
-- -------------------------------------------------------------------------------------------
with
first_names as (
  select array['Ana', 'Ben', 'Carla', 'Dario', 'Elena', 'Felix', 'Gina', 'Hugo', 'Isa', 'Jun',
               'Kara', 'Leo', 'Mara', 'Nico', 'Olga', 'Paolo', 'Quin', 'Rosa', 'Sam', 'Tina'] as v
),
last_names as (
  select array['Sample', 'Placeholder', 'Testcase', 'Demo', 'Fakename', 'Example', 'Mockdata'] as v
),
alumni as (
  select
    n,
    case
      when n <= 20 then 'active'
      when n <= 23 then 'grace'
      when n <= 26 then 'lapsed'
      when n = 27 then 'suspended'
      when n <= 29 then 'archived'
      when n <= 31 then 'pending_payment'
      when n <= 33 then 'applied'
      else 'rejected'
    end as status
  from generate_series(1, 35) as n
),
cycling as (
  select
    n,
    case
      when n <= 14 then 'active'
      when n <= 16 then 'grace'
      when n <= 18 then 'lapsed'
      when n = 19 then 'suspended'
      when n = 20 then 'archived'
      when n <= 22 then 'pending_payment'
      when n <= 24 then 'applied'
      else 'rejected'
    end as status
  from generate_series(1, 25) as n
),
rows as (
  select
    'a0000000-0000-4000-8000-000000000001'::uuid as org_id,
    'SAA' as prefix,
    a.n,
    a.status,
    (array['c0000000-0000-4000-8000-000000000011', 'c0000000-0000-4000-8000-000000000012',
           'c0000000-0000-4000-8000-000000000011', 'c0000000-0000-4000-8000-000000000013',
           'c0000000-0000-4000-8000-000000000014'])[1 + a.n % 5]::uuid as level_id,
    (1990 + (a.n * 7) % 33)::text as batch,
    jsonb_build_object(
      'd0000000-0000-4000-8000-000000000011',
      (array['BS Sample Science', 'BA Placeholder Studies', 'BS Testing', 'AB Demo Arts'])[1 + a.n % 4],
      'd0000000-0000-4000-8000-000000000012',
      (array['S', 'M', 'L', 'XL'])[1 + a.n % 4]
    ) as custom,
    a.n % 3 <> 0 as directory_opt_in
  from alumni a
  union all
  select
    'a0000000-0000-4000-8000-000000000002'::uuid,
    'SCC',
    c.n + 100,
    c.status,
    (array['c0000000-0000-4000-8000-000000000021', 'c0000000-0000-4000-8000-000000000022',
           'c0000000-0000-4000-8000-000000000022', 'c0000000-0000-4000-8000-000000000023',
           'c0000000-0000-4000-8000-000000000024'])[1 + c.n % 5]::uuid,
    null,
    jsonb_build_object(
      'd0000000-0000-4000-8000-000000000021', (array['Road', 'Mountain', 'Gravel', 'Folding'])[1 + c.n % 4],
      'd0000000-0000-4000-8000-000000000022', 'Contact ' || c.n || ' Placeholder',
      'd0000000-0000-4000-8000-000000000023', to_char(current_date - (c.n * 9), 'YYYY-MM-DD')
    ),
    c.n % 2 = 0
  from cycling c
),
named as (
  select
    r.*,
    (select v from first_names)[1 + r.n % 20] as first_name,
    (select v from last_names)[1 + (r.n / 20 + r.n % 3 + r.n) % 7] as last_name
  from rows r
)
insert into membership.members (
  org_id, email, full_name, member_no, level_id, status, joined_on, expires_on,
  directory_opt_in, batch, custom, consent_at
)
select
  m.org_id,
  lower(m.first_name || '.' || m.last_name || '.' || m.n) || '@example.com',
  m.first_name || ' ' || m.last_name,
  case
    when m.status in ('applied', 'pending_payment', 'rejected') then null
    else m.prefix || '-' || lpad((m.n % 100)::text, 5, '0')
  end,
  m.level_id,
  m.status,
  case
    when m.status in ('applied', 'pending_payment', 'rejected') then null
    else current_date - (400 + (m.n % 100) * 11)
  end,
  case
    when m.status in ('applied', 'pending_payment', 'rejected') then null
    -- lifetime levels never expire
    when m.level_id in ('c0000000-0000-4000-8000-000000000014', 'c0000000-0000-4000-8000-000000000024') then null
    when m.status = 'active' then current_date + 20 + ((m.n % 100) * 13) % 330
    when m.status = 'grace' then current_date - (3 + m.n % 10)
    when m.status = 'lapsed' then current_date - (60 + m.n % 30)
    when m.status = 'suspended' then current_date + 90
    else current_date - 200
  end,
  m.directory_opt_in and m.status = 'active',
  m.batch,
  m.custom,
  now() - make_interval(days => (m.n % 100)::int)
from named m;

-- Two members have claimed their record (linked to a fake auth user).
update membership.members set profile_id = 'b0000000-0000-4000-8000-000000000005', email = 'alumni.member@example.com'
where org_id = 'a0000000-0000-4000-8000-000000000001' and member_no = 'SAA-00001';
update membership.members set profile_id = 'b0000000-0000-4000-8000-000000000006', email = 'cycling.member@example.com'
where org_id = 'a0000000-0000-4000-8000-000000000002' and member_no = 'SCC-00001';

-- A few realistic status changes on top of the initial rows written by the trigger.
insert into membership.member_status_history (org_id, member_id, from_status, to_status, reason, changed_by, changed_at)
select m.org_id, m.id, 'active', 'grace', 'Membership expired; grace period started.', null, now() - interval '5 days'
from membership.members m where m.status = 'grace';

insert into membership.member_status_history (org_id, member_id, from_status, to_status, reason, changed_by, changed_at)
select m.org_id, m.id, 'grace', 'lapsed', 'Grace period ended without payment.', null, now() - interval '30 days'
from membership.members m where m.status = 'lapsed';

-- -------------------------------------------------------------------------------------------
-- Applications (linked to the applied / pending_payment / rejected members)
-- -------------------------------------------------------------------------------------------
insert into membership.applications (
  org_id, applicant_email, applicant_name, level_id, member_id, answers, documents,
  status, reviewer_id, notes, decided_at, created_at
)
select
  m.org_id,
  m.email,
  m.full_name,
  m.level_id,
  m.id,
  jsonb_build_object('how_did_you_hear', 'From a friend (sample answer)'),
  case when m.org_id = 'a0000000-0000-4000-8000-000000000001'
    then jsonb_build_array(jsonb_build_object('field_id', 'd0000000-0000-4000-8000-000000000013',
                                              'path', 'sample-alumni/applications/' || m.id || '/diploma.pdf'))
    else '[]'::jsonb
  end,
  case m.status when 'applied' then 'submitted' when 'pending_payment' then 'approved' else 'rejected' end,
  case when m.status = 'applied' then null
       when m.org_id = 'a0000000-0000-4000-8000-000000000001' then 'b0000000-0000-4000-8000-000000000001'::uuid
       else 'b0000000-0000-4000-8000-000000000004'::uuid end,
  case when m.status = 'rejected' then 'Could not verify eligibility (sample note).' end,
  case when m.status = 'applied' then null else now() - interval '2 days' end,
  now() - interval '7 days'
from membership.members m
where m.status in ('applied', 'pending_payment', 'rejected');

-- -------------------------------------------------------------------------------------------
-- Invoices: one per member who has a number or is awaiting first payment.
--   active: paid (a few open renewals, one waived) | grace: open | lapsed: void
--   suspended / archived: paid (older) | pending_payment: open
-- -------------------------------------------------------------------------------------------
with billable as (
  select
    m.*,
    l.dues_centavos,
    l.period,
    o.slug,
    row_number() over (partition by m.org_id order by m.member_no nulls last, m.email) as seq
  from membership.members m
  join membership.membership_levels l on l.org_id = m.org_id and l.id = m.level_id
  join membership.organizations o on o.id = m.org_id
  where m.status not in ('applied', 'rejected')
)
insert into membership.invoices (
  org_id, member_id, invoice_no, amount_centavos, due_on, period_start, period_end, status, waived_reason, created_at
)
select
  b.org_id,
  b.id,
  'INV-' || lpad(b.seq::text, 5, '0'),
  b.dues_centavos,
  coalesce(b.expires_on, current_date + 14),
  case when b.period = 'lifetime' then null else coalesce(b.expires_on, current_date) - case b.period when 'month' then 30 else 365 end end,
  case when b.period = 'lifetime' then null else coalesce(b.expires_on, current_date) end,
  case
    when b.status = 'pending_payment' then 'open'
    when b.status = 'grace' then 'open'
    when b.dues_centavos = 0 then 'waived'
    when b.status = 'lapsed' then 'void'
    when b.status = 'active' and b.seq % 7 = 0 then 'open'
    when b.status = 'active' and b.seq = 5 then 'waived'
    else 'paid'
  end,
  case
    when b.status <> 'pending_payment' and b.dues_centavos = 0 then 'Free level (Junior).'
    when b.dues_centavos > 0 and b.status = 'active' and b.seq % 7 <> 0 and b.seq = 5 then 'Board-approved hardship waiver (sample).'
  end,
  now() - make_interval(days => (b.seq % 40)::int)
from billable b;

-- Payments: confirmed for paid invoices, pending (with proof) for some open ones, one rejected.
with numbered as (
  select
    i.*,
    row_number() over (partition by i.org_id order by i.invoice_no) as seq,
    case when i.org_id = 'a0000000-0000-4000-8000-000000000001'
      then 'b0000000-0000-4000-8000-000000000002'::uuid   -- alumni treasurer
      else 'b0000000-0000-4000-8000-000000000003'::uuid   -- cycling owner
    end as reviewer
  from membership.invoices i
)
insert into membership.payments (
  org_id, invoice_id, amount_centavos, method, reference_no, proof_path, status, confirmed_by, confirmed_at, created_at
)
select
  n.org_id,
  n.id,
  n.amount_centavos,
  (array['gcash', 'bank', 'cash'])[1 + n.seq % 3],
  case when n.seq % 3 = 2 then null
       else 'SAMPLE-' || upper(substr(md5(n.id::text), 1, 10)) end,
  case when n.seq % 3 = 2 then null
       else n.org_id || '/' || n.member_id || '/' || n.id || '.jpg' end,  -- bucket payment-proofs
  case when n.status = 'paid' then 'confirmed' when n.seq % 4 = 1 then 'rejected' else 'pending' end,
  case when n.status = 'paid' or n.seq % 4 = 1 then n.reviewer end,
  case when n.status = 'paid' or n.seq % 4 = 1 then now() - make_interval(days => (n.seq % 20)::int) end,
  now() - make_interval(days => (n.seq % 20)::int + 1)
from numbered n
where n.amount_centavos > 0
  and (n.status = 'paid' or (n.status = 'open' and n.seq % 4 <> 3));

-- Receipts for every confirmed payment.
with numbered as (
  select p.*, row_number() over (partition by p.org_id order by p.confirmed_at, p.id) as seq
  from membership.payments p
  where p.status = 'confirmed'
)
insert into membership.receipts (org_id, payment_id, receipt_no, pdf_path)
select n.org_id, n.id, 'OR-' || lpad(n.seq::text, 5, '0'), 'receipts/' || n.org_id || '/' || n.id || '.pdf'
from numbered n;

-- -------------------------------------------------------------------------------------------
-- Announcements, outbox, audit log
-- -------------------------------------------------------------------------------------------
insert into membership.announcements (org_id, subject, body, segment, scheduled_for, sent_at, created_by) values
  ('a0000000-0000-4000-8000-000000000001', 'Grand homecoming (sample)',
   'Join us for the sample homecoming at the sample venue. This is placeholder text.',
   '{"statuses": ["active", "grace"]}', now() - interval '10 days', now() - interval '10 days',
   'b0000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000001', 'Dues reminder (sample)',
   'Annual dues for next year open soon. This is placeholder text.',
   '{"statuses": ["active"]}', now() + interval '7 days', null,
   'b0000000-0000-4000-8000-000000000001'),
  ('a0000000-0000-4000-8000-000000000002', 'Sunday group ride (sample)',
   'Assembly at the sample meeting point, 5:00 AM. This is placeholder text.',
   '{}', now() - interval '3 days', now() - interval '3 days',
   'b0000000-0000-4000-8000-000000000004');

insert into membership.outbox (org_id, to_email, template, payload, status, sent_at)
select m.org_id, m.email, 'renewal_reminder',
       jsonb_build_object('member_id', m.id, 'expires_on', m.expires_on),
       case when m.status = 'grace' then 'sent' else 'queued' end,
       case when m.status = 'grace' then now() - interval '4 days' end
from membership.members m
where m.status in ('grace')
   or (m.status = 'active' and m.expires_on < current_date + 45);

insert into membership.outbox (org_id, to_email, template, payload, status, sent_at)
select a.org_id, a.applicant_email, 'application_received', jsonb_build_object('application_id', a.id), 'sent',
       now() - interval '6 days'
from membership.applications a
where a.status = 'submitted';

insert into membership.audit_log (org_id, actor_id, action, target_table, target_id, before, after)
select a.org_id, a.reviewer_id, 'application.' || a.status, 'applications', a.id,
       jsonb_build_object('status', 'submitted'), jsonb_build_object('status', a.status)
from membership.applications a
where a.status <> 'submitted';

-- -------------------------------------------------------------------------------------------
-- Counters: continue after the highest number used above.
-- -------------------------------------------------------------------------------------------
insert into membership.org_counters (org_id, name, value)
select o.id, c.name, coalesce(c.max_value, 0)
from membership.organizations o
cross join lateral (
  select 'member_no' as name, max(substring(m.member_no from '[0-9]+$')::bigint) as max_value
  from membership.members m where m.org_id = o.id
  union all
  select 'invoice_no', max(substring(i.invoice_no from '[0-9]+$')::bigint)
  from membership.invoices i where i.org_id = o.id
  union all
  select 'receipt_no', max(substring(r.receipt_no from '[0-9]+$')::bigint)
  from membership.receipts r where r.org_id = o.id
) c;
