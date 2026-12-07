-- Data foundation: multi-tenant membership platform (Philippine clubs and alumni groups).
--
-- Every org-scoped table has `org_id uuid not null` and RLS. Officer access is per org via
-- membership.org_roles (owner | admin | treasurer). Members see only their own rows.
--
-- Platform admin vs org officers:
--   membership.user_roles / membership.is_admin() from the init migration are left untouched in
--   behaviour. They now mean PLATFORM admin (the operators of this SaaS), who can READ every org.
--   Org officers are rows in membership.org_roles and are checked with membership.has_org_role().
--
-- Conventions for later migrations:
--   * money is integer centavos (`*_centavos`), never numeric pesos
--   * sequential human numbers (member_no, invoice_no, receipt_no) come from membership.next_number()
--   * cross-table references inside an org use composite FKs (org_id, x_id) so rows can never
--     point at another org's data
--   * SECURITY DEFINER functions pin `search_path = ''` and schema-qualify every name

comment on table membership.user_roles is
  'PLATFORM role per auth user (operators of the SaaS, not org officers). Missing row = member. Org officers live in membership.org_roles.';
comment on function membership.is_admin() is
  'True when the current auth user is a PLATFORM admin (membership.user_roles). Platform admins can read every org. Org officers: use membership.has_org_role().';

-- =============================================================================================
-- Tables
-- =============================================================================================

-- ---------------------------------------------------------------------------------------------
-- organizations: one row per tenant (club / alumni group).
-- ---------------------------------------------------------------------------------------------
create table membership.organizations (
  id uuid primary key default gen_random_uuid(),
  slug text not null,
  name text not null,
  logo_path text,
  primary_color text,
  settings jsonb not null default
    '{"membership_year": "calendar", "grace_days": 30, "directory_enabled": false, "plan": "free"}'::jsonb,
  created_at timestamptz not null default now(),
  constraint organizations_slug_key unique (slug),
  constraint organizations_slug_format check (
    slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) between 3 and 63
  ),
  constraint organizations_name_length check (char_length(btrim(name)) between 1 and 200),
  constraint organizations_primary_color_hex check (
    primary_color is null or primary_color ~ '^#[0-9A-Fa-f]{6}$'
  ),
  constraint organizations_settings_shape check (
    jsonb_typeof(settings) = 'object'
    and settings ->> 'membership_year' in ('calendar', 'anniversary')
    and jsonb_typeof(settings -> 'directory_enabled') = 'boolean'
    and jsonb_typeof(settings -> 'plan') = 'string'
  ),
  constraint organizations_settings_grace_days check (
    case
      when jsonb_typeof(settings -> 'grace_days') = 'number'
        and settings ->> 'grace_days' ~ '^[0-9]{1,3}$'
        then (settings ->> 'grace_days')::integer <= 365
      else false
    end
  )
);

comment on table membership.organizations is
  'Tenant (club / alumni group). settings: membership_year calendar|anniversary, grace_days int, directory_enabled bool, plan text. Missing settings keys are filled with defaults by trigger.';

-- ---------------------------------------------------------------------------------------------
-- profiles: one per auth user (not org-scoped). Created automatically on sign-up (trigger below).
-- ---------------------------------------------------------------------------------------------
create table membership.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  email text,
  phone text,
  photo_path text,
  created_at timestamptz not null default now(),
  constraint profiles_display_name_length check (display_name is null or char_length(display_name) <= 200),
  constraint profiles_phone_format check (phone is null or phone ~ '^\+?[0-9 ()-]{7,20}$')
);

comment on table membership.profiles is 'One row per auth user (id = auth.users.id). Not org-scoped.';

-- ---------------------------------------------------------------------------------------------
-- org_roles: org officers.
-- ---------------------------------------------------------------------------------------------
create table membership.org_roles (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references membership.organizations (id) on delete cascade,
  profile_id uuid not null references membership.profiles (id) on delete cascade,
  role text not null,
  created_at timestamptz not null default now(),
  constraint org_roles_role_check check (role in ('owner', 'admin', 'treasurer')),
  constraint org_roles_org_profile_key unique (org_id, profile_id)
);

create index org_roles_profile_id_idx on membership.org_roles (profile_id);

comment on table membership.org_roles is 'Org officers. owner: everything; admin: everything except owner roles (finance included); treasurer: invoices/payments/receipts.';

-- ---------------------------------------------------------------------------------------------
-- membership_levels
-- ---------------------------------------------------------------------------------------------
create table membership.membership_levels (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references membership.organizations (id) on delete cascade,
  name text not null,
  description text,
  dues_centavos integer not null default 0,
  period text not null default 'year',
  approval text not null default 'auto',
  max_members integer,
  sort_order integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint membership_levels_org_id_id_key unique (org_id, id),
  constraint membership_levels_org_name_key unique (org_id, name),
  constraint membership_levels_name_length check (char_length(btrim(name)) between 1 and 100),
  constraint membership_levels_dues_nonnegative check (dues_centavos >= 0),
  constraint membership_levels_period_check check (period in ('year', 'month', 'lifetime')),
  constraint membership_levels_approval_check check (approval in ('auto', 'review')),
  constraint membership_levels_max_members_positive check (max_members is null or max_members > 0)
);

create index membership_levels_org_sort_idx on membership.membership_levels (org_id, sort_order);

-- ---------------------------------------------------------------------------------------------
-- members: a person's membership in one org. profile_id is null until the person claims it.
-- ---------------------------------------------------------------------------------------------
create table membership.members (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references membership.organizations (id) on delete cascade,
  profile_id uuid references membership.profiles (id) on delete set null,
  email text not null,
  full_name text not null,
  member_no text,
  level_id uuid not null,
  status text not null default 'applied',
  joined_on date,
  expires_on date,
  directory_opt_in boolean not null default false,
  batch text,
  custom jsonb not null default '{}'::jsonb,
  consent_at timestamptz,
  created_at timestamptz not null default now(),
  constraint members_org_id_id_key unique (org_id, id),
  constraint members_org_member_no_key unique (org_id, member_no),
  constraint members_level_fk foreign key (org_id, level_id)
    references membership.membership_levels (org_id, id),
  constraint members_status_check check (
    status in ('applied', 'pending_payment', 'active', 'grace', 'lapsed', 'suspended', 'rejected', 'archived')
  ),
  constraint members_email_format check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  constraint members_full_name_length check (char_length(btrim(full_name)) between 1 and 200),
  constraint members_member_no_required check (
    status in ('applied', 'pending_payment', 'rejected') or member_no is not null
  ),
  constraint members_dates_order check (
    joined_on is null or expires_on is null or expires_on >= joined_on
  ),
  constraint members_custom_object check (jsonb_typeof(custom) = 'object')
);

create unique index members_org_email_key on membership.members (org_id, lower(email));
create unique index members_org_profile_key on membership.members (org_id, profile_id)
  where profile_id is not null;
create index members_org_status_idx on membership.members (org_id, status);
create index members_org_expires_on_idx on membership.members (org_id, expires_on);
create index members_org_level_idx on membership.members (org_id, level_id);
create index members_profile_id_idx on membership.members (profile_id);

comment on column membership.members.custom is 'Values of membership.custom_fields, keyed by custom_fields.id (uuid as text).';
comment on column membership.members.status is
  'Lifecycle (enforced by trigger): applied->pending_payment|rejected, pending_payment->active, active->grace|suspended|archived, grace->active|lapsed, lapsed->active|archived, suspended->active|archived. Change it with membership.change_member_status() to record a reason.';

-- ---------------------------------------------------------------------------------------------
-- member_status_history: written only by trigger on members.
-- ---------------------------------------------------------------------------------------------
create table membership.member_status_history (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references membership.organizations (id) on delete cascade,
  member_id uuid not null,
  from_status text,
  to_status text not null,
  reason text,
  changed_by uuid references membership.profiles (id) on delete set null,
  changed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint member_status_history_member_fk foreign key (org_id, member_id)
    references membership.members (org_id, id) on delete cascade,
  constraint member_status_history_from_check check (
    from_status is null
    or from_status in ('applied', 'pending_payment', 'active', 'grace', 'lapsed', 'suspended', 'rejected', 'archived')
  ),
  constraint member_status_history_to_check check (
    to_status in ('applied', 'pending_payment', 'active', 'grace', 'lapsed', 'suspended', 'rejected', 'archived')
  )
);

create index member_status_history_member_idx on membership.member_status_history (member_id, changed_at desc);
create index member_status_history_org_idx on membership.member_status_history (org_id, changed_at desc);

-- ---------------------------------------------------------------------------------------------
-- applications: public apply form. Anonymous visitors may insert (never read).
-- ---------------------------------------------------------------------------------------------
create table membership.applications (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references membership.organizations (id) on delete cascade,
  applicant_email text not null,
  applicant_name text not null,
  profile_id uuid references membership.profiles (id) on delete set null,
  level_id uuid not null,
  member_id uuid,
  answers jsonb not null default '{}'::jsonb,
  documents jsonb not null default '[]'::jsonb,
  status text not null default 'submitted',
  reviewer_id uuid references membership.profiles (id) on delete set null,
  notes text,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  constraint applications_level_fk foreign key (org_id, level_id)
    references membership.membership_levels (org_id, id),
  constraint applications_member_fk foreign key (org_id, member_id)
    references membership.members (org_id, id) on delete set null (member_id),
  constraint applications_status_check check (status in ('submitted', 'approved', 'rejected')),
  constraint applications_decided_consistency check (
    (status = 'submitted' and decided_at is null) or (status <> 'submitted' and decided_at is not null)
  ),
  constraint applications_email_format check (applicant_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  constraint applications_name_length check (char_length(btrim(applicant_name)) between 1 and 200),
  constraint applications_answers_object check (jsonb_typeof(answers) = 'object'),
  constraint applications_documents_array check (jsonb_typeof(documents) = 'array')
);

create index applications_org_status_idx on membership.applications (org_id, status, created_at desc);
create index applications_profile_id_idx on membership.applications (profile_id);
create index applications_member_id_idx on membership.applications (member_id);

comment on column membership.applications.member_id is 'Member row created for this application (set on approval).';

-- ---------------------------------------------------------------------------------------------
-- custom_fields: per-org extra member fields. Values live in members.custom.
-- ---------------------------------------------------------------------------------------------
create table membership.custom_fields (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references membership.organizations (id) on delete cascade,
  label text not null,
  field_type text not null,
  options jsonb not null default '[]'::jsonb,
  required boolean not null default false,
  show_in_directory boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  constraint custom_fields_org_label_key unique (org_id, label),
  constraint custom_fields_label_length check (char_length(btrim(label)) between 1 and 100),
  constraint custom_fields_type_check check (field_type in ('text', 'choice', 'date', 'file')),
  constraint custom_fields_options_array check (jsonb_typeof(options) = 'array'),
  constraint custom_fields_choice_has_options check (
    case
      when field_type = 'choice' and jsonb_typeof(options) = 'array' then jsonb_array_length(options) > 0
      else true
    end
  )
);

create index custom_fields_org_sort_idx on membership.custom_fields (org_id, sort_order);

-- ---------------------------------------------------------------------------------------------
-- invoices (money in centavos)
-- ---------------------------------------------------------------------------------------------
create table membership.invoices (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references membership.organizations (id) on delete cascade,
  member_id uuid not null,
  invoice_no text not null,
  amount_centavos integer not null,
  due_on date not null,
  period_start date,
  period_end date,
  status text not null default 'open',
  waived_reason text,
  created_at timestamptz not null default now(),
  constraint invoices_org_id_id_key unique (org_id, id),
  constraint invoices_org_invoice_no_key unique (org_id, invoice_no),
  constraint invoices_member_fk foreign key (org_id, member_id)
    references membership.members (org_id, id),
  constraint invoices_amount_nonnegative check (amount_centavos >= 0),
  constraint invoices_status_check check (status in ('open', 'paid', 'waived', 'void')),
  constraint invoices_period_order check (
    period_start is null or period_end is null or period_end >= period_start
  ),
  constraint invoices_waived_reason_required check (
    status <> 'waived' or (waived_reason is not null and btrim(waived_reason) <> '')
  )
);

create index invoices_org_status_due_idx on membership.invoices (org_id, status, due_on);
create index invoices_org_member_idx on membership.invoices (org_id, member_id);

-- ---------------------------------------------------------------------------------------------
-- payments: members submit (pending) with proof; treasurer or admin confirms or rejects.
-- ---------------------------------------------------------------------------------------------
create table membership.payments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references membership.organizations (id) on delete cascade,
  invoice_id uuid not null,
  amount_centavos integer not null,
  method text not null,
  reference_no text,
  proof_path text,
  status text not null default 'pending',
  confirmed_by uuid references membership.profiles (id) on delete set null,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint payments_org_id_id_key unique (org_id, id),
  constraint payments_invoice_fk foreign key (org_id, invoice_id)
    references membership.invoices (org_id, id),
  constraint payments_amount_positive check (amount_centavos > 0),
  constraint payments_method_check check (method in ('gcash', 'bank', 'cash')),
  constraint payments_status_check check (status in ('pending', 'confirmed', 'rejected')),
  constraint payments_pending_unreviewed check (
    status <> 'pending' or (confirmed_by is null and confirmed_at is null)
  ),
  constraint payments_confirmed_has_time check (status <> 'confirmed' or confirmed_at is not null)
);

create index payments_org_status_idx on membership.payments (org_id, status, created_at desc);
create index payments_org_invoice_idx on membership.payments (org_id, invoice_id);
-- Same GCash/bank reference cannot be used twice in one org (rejected payments excluded).
create unique index payments_org_reference_key on membership.payments (org_id, method, reference_no)
  where reference_no is not null and status <> 'rejected';

comment on column membership.payments.confirmed_at is 'When the payment was reviewed (confirmed or rejected).';

-- ---------------------------------------------------------------------------------------------
-- receipts: one per confirmed payment.
-- ---------------------------------------------------------------------------------------------
create table membership.receipts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references membership.organizations (id) on delete cascade,
  payment_id uuid not null,
  receipt_no text not null,
  pdf_path text,
  created_at timestamptz not null default now(),
  constraint receipts_org_receipt_no_key unique (org_id, receipt_no),
  constraint receipts_payment_key unique (payment_id),
  constraint receipts_payment_fk foreign key (org_id, payment_id)
    references membership.payments (org_id, id)
);

-- ---------------------------------------------------------------------------------------------
-- announcements
-- ---------------------------------------------------------------------------------------------
create table membership.announcements (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references membership.organizations (id) on delete cascade,
  subject text not null,
  body text not null,
  segment jsonb not null default '{}'::jsonb,
  scheduled_for timestamptz,
  sent_at timestamptz,
  created_by uuid references membership.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint announcements_subject_length check (char_length(btrim(subject)) between 1 and 200),
  constraint announcements_segment_object check (jsonb_typeof(segment) = 'object')
);

create index announcements_org_created_idx on membership.announcements (org_id, created_at desc);
create index announcements_due_idx on membership.announcements (scheduled_for) where sent_at is null;

comment on column membership.announcements.segment is 'Audience filter, e.g. {"statuses": ["active"], "level_ids": ["..."], "batch": "2010"}. Empty = all members.';

-- ---------------------------------------------------------------------------------------------
-- outbox: every "email" goes here. NOTHING EVER SENDS REAL EMAIL.
-- ---------------------------------------------------------------------------------------------
create table membership.outbox (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references membership.organizations (id) on delete cascade,
  to_email text not null,
  template text not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'queued',
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  constraint outbox_to_email_format check (to_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  constraint outbox_template_format check (template ~ '^[a-z0-9_.-]{1,64}$'),
  constraint outbox_payload_object check (jsonb_typeof(payload) = 'object'),
  constraint outbox_status_check check (status in ('queued', 'sent', 'failed')),
  constraint outbox_sent_has_time check (status <> 'sent' or sent_at is not null)
);

create index outbox_org_status_idx on membership.outbox (org_id, status, created_at desc);

comment on table membership.outbox is 'Simulated email queue. Nothing sends real email; a viewer page shows these rows.';

-- ---------------------------------------------------------------------------------------------
-- audit_log: append-only.
-- ---------------------------------------------------------------------------------------------
create table membership.audit_log (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references membership.organizations (id) on delete cascade,
  actor_id uuid references membership.profiles (id) on delete set null,
  action text not null,
  target_table text,
  target_id uuid,
  before jsonb,
  after jsonb,
  created_at timestamptz not null default now(),
  constraint audit_log_action_format check (action ~ '^[a-z0-9_.:-]{1,64}$')
);

create index audit_log_org_created_idx on membership.audit_log (org_id, created_at desc);
create index audit_log_target_idx on membership.audit_log (org_id, target_table, target_id);

-- ---------------------------------------------------------------------------------------------
-- org_counters: sequential numbers per org. Use membership.next_number(); never write directly.
-- ---------------------------------------------------------------------------------------------
create table membership.org_counters (
  org_id uuid not null references membership.organizations (id) on delete cascade,
  name text not null,
  value bigint not null default 0,
  created_at timestamptz not null default now(),
  primary key (org_id, name),
  constraint org_counters_name_check check (name in ('member_no', 'invoice_no', 'receipt_no')),
  constraint org_counters_value_nonnegative check (value >= 0)
);

-- =============================================================================================
-- Helper functions (SECURITY DEFINER: bypass RLS inside, so policies do not recurse)
-- =============================================================================================

create or replace function membership.has_org_role(org uuid, roles text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from membership.org_roles r
    where r.org_id = org
      and r.profile_id = (select auth.uid())
      and r.role = any (roles)
  );
$$;

comment on function membership.has_org_role(uuid, text[]) is
  'True when the current auth user holds one of `roles` (owner|admin|treasurer) in `org`. Use in RLS policies.';

create or replace function membership.is_org_member(org uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    membership.has_org_role(org, array['owner', 'admin', 'treasurer'])
    or exists (
      select 1
      from membership.members m
      where m.org_id = org
        and m.profile_id = (select auth.uid())
    );
$$;

comment on function membership.is_org_member(uuid) is
  'True when the current auth user is an officer of `org` or has a (claimed) member row in it.';

create or replace function membership.is_my_member(member uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from membership.members m
    where m.id = member
      and m.profile_id = (select auth.uid())
  );
$$;

comment on function membership.is_my_member(uuid) is 'True when member row `member` belongs to the current auth user.';

create or replace function membership.is_my_invoice(invoice uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from membership.invoices i
    join membership.members m on m.org_id = i.org_id and m.id = i.member_id
    where i.id = invoice
      and m.profile_id = (select auth.uid())
  );
$$;

comment on function membership.is_my_invoice(uuid) is 'True when invoice `invoice` is billed to the current auth user''s member row.';

-- Lifecycle rules. Mirror of src/lib/domain/member-status.ts (keep both in sync).
create or replace function membership.is_valid_status_transition(from_status text, to_status text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select (from_status || '>' || to_status) = any (array[
    'applied>pending_payment',
    'applied>rejected',
    'pending_payment>active',
    'active>grace',
    'active>suspended',
    'active>archived',
    'grace>active',
    'grace>lapsed',
    'lapsed>active',
    'lapsed>archived',
    'suspended>active',
    'suspended>archived'
  ]);
$$;

-- Atomic per-org counter. The upsert takes a row lock, so concurrent callers get distinct values.
create or replace function membership.next_number(org uuid, counter text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_value bigint;
begin
  if counter not in ('member_no', 'invoice_no', 'receipt_no') then
    raise exception 'unknown counter %', counter using errcode = '22023';
  end if;

  -- Signed-in callers must be officers of the org. Calls without a user (service role,
  -- SQL editor, other SECURITY DEFINER functions run by the server) are allowed.
  if (select auth.uid()) is not null
     and not (
       membership.has_org_role(org, array['owner', 'admin', 'treasurer'])
       or membership.is_admin()
     ) then
    raise exception 'not allowed to number records for this organization' using errcode = '42501';
  end if;

  insert into membership.org_counters as c (org_id, name, value)
  values (org, counter, 1)
  on conflict (org_id, name) do update set value = c.value + 1
  returning c.value into v_value;

  return v_value;
end;
$$;

comment on function membership.next_number(uuid, text) is
  'Next sequential number for counter member_no|invoice_no|receipt_no in org. Atomic (row lock). Officers only.';

-- Self-serve org creation: creates the org and makes the caller its owner.
create or replace function membership.create_organization(org_slug text, org_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_org uuid;
begin
  if v_uid is null then
    raise exception 'sign in to create an organization' using errcode = '42501';
  end if;

  insert into membership.profiles (id, email)
  select u.id, u.email from auth.users u where u.id = v_uid
  on conflict (id) do nothing;

  insert into membership.organizations (slug, name)
  values (org_slug, org_name)
  returning id into v_org;

  insert into membership.org_roles (org_id, profile_id, role)
  values (v_org, v_uid, 'owner');

  return v_org;
end;
$$;

comment on function membership.create_organization(text, text) is 'Creates an organization owned by the current auth user. Returns its id.';

-- Change a member's status with a reason (recorded in member_status_history).
-- SECURITY INVOKER: the caller's RLS and the member guard trigger still apply.
create or replace function membership.change_member_status(member uuid, new_status text, reason text default null)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_updated boolean;
begin
  perform set_config('membership.status_reason', coalesce(reason, ''), true);

  update membership.members m
  set status = new_status
  where m.id = member;
  v_updated := found;

  perform set_config('membership.status_reason', '', true);

  if not v_updated then
    raise exception 'member not found or not allowed' using errcode = '42501';
  end if;
end;
$$;

-- Link member rows whose email matches the signed-in user's verified email.
create or replace function membership.claim_my_memberships()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_email text;
  v_count integer;
begin
  if v_uid is null then
    raise exception 'sign in to claim memberships' using errcode = '42501';
  end if;

  select u.email into v_email
  from auth.users u
  where u.id = v_uid and u.email_confirmed_at is not null;

  if v_email is null then
    return 0;
  end if;

  insert into membership.profiles (id, email)
  values (v_uid, v_email)
  on conflict (id) do nothing;

  update membership.members m
  set profile_id = v_uid
  where m.profile_id is null
    and lower(m.email) = lower(v_email)
    and not exists (
      select 1 from membership.members o where o.org_id = m.org_id and o.profile_id = v_uid
    );

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

comment on function membership.claim_my_memberships() is
  'Sets members.profile_id = auth.uid() on unclaimed member rows whose email equals the caller''s confirmed email. Returns rows claimed.';

-- =============================================================================================
-- Triggers
-- =============================================================================================

-- Profiles for new auth users, plus a backfill for users who signed in before this migration.
create or replace function membership.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into membership.profiles (id, email, display_name)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger membership_on_auth_user_created
  after insert on auth.users
  for each row execute function membership.handle_new_auth_user();

insert into membership.profiles (id, email, display_name)
select u.id, u.email, coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name')
from auth.users u
on conflict (id) do nothing;

-- Organizations: fill missing settings keys with defaults; only platform admins change `plan`.
create or replace function membership.organizations_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.settings := jsonb_build_object(
    'membership_year', 'calendar',
    'grace_days', 30,
    'directory_enabled', false,
    'plan', 'free'
  ) || coalesce(new.settings, '{}'::jsonb);

  if current_user in ('anon', 'authenticated') and not membership.is_admin() then
    if tg_op = 'INSERT' and new.settings ->> 'plan' <> 'free' then
      raise exception 'only platform admins can set the plan' using errcode = '42501';
    elsif tg_op = 'UPDATE' and new.settings -> 'plan' is distinct from old.settings -> 'plan' then
      raise exception 'only platform admins can change the plan' using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

create trigger organizations_before_write
  before insert or update on membership.organizations
  for each row execute function membership.organizations_before_write();

-- org_roles: an org must always keep at least one owner (except when the org itself is deleted).
create or replace function membership.org_roles_keep_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.role = 'owner'
     and (tg_op = 'DELETE' or new.role <> 'owner' or new.org_id <> old.org_id)
     and exists (select 1 from membership.organizations o where o.id = old.org_id)
     and not exists (
       select 1 from membership.org_roles r
       where r.org_id = old.org_id and r.role = 'owner' and r.id <> old.id
     ) then
    raise exception 'an organization needs at least one owner' using errcode = '23514';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

create trigger org_roles_keep_owner
  before update or delete on membership.org_roles
  for each row execute function membership.org_roles_keep_owner();

-- members: enforce lifecycle transitions.
create or replace function membership.members_check_status_transition()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status is distinct from old.status
     and not membership.is_valid_status_transition(old.status, new.status) then
    raise exception 'invalid member status transition % -> %', old.status, new.status
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger members_check_status_transition
  before update of status on membership.members
  for each row execute function membership.members_check_status_transition();

-- members: column guard for non-manager API users (RLS cannot restrict columns per role).
--   owner/admin (and platform admin): any column
--   treasurer: status, joined_on, expires_on (activation / renewal after payment)
--   the member themself: full_name, directory_opt_in, custom, consent_at
-- Runs as the caller (not SECURITY DEFINER) so SECURITY DEFINER functions and the service role,
-- whose current_user is not anon/authenticated, are not restricted.
create or replace function membership.members_guard_update()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_treasurer boolean;
  v_self boolean;
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  if membership.is_admin() or membership.has_org_role(old.org_id, array['owner', 'admin']) then
    return new;
  end if;

  v_treasurer := membership.has_org_role(old.org_id, array['treasurer']);
  v_self := old.profile_id is not null and old.profile_id = v_uid;

  if (new.id, new.org_id, new.profile_id, new.email, new.member_no, new.level_id, new.batch, new.created_at)
     is distinct from
     (old.id, old.org_id, old.profile_id, old.email, old.member_no, old.level_id, old.batch, old.created_at) then
    raise exception 'only org owners/admins can change these member fields' using errcode = '42501';
  end if;

  if not v_treasurer
     and (new.status, new.joined_on, new.expires_on) is distinct from (old.status, old.joined_on, old.expires_on) then
    raise exception 'only org officers can change membership status or dates' using errcode = '42501';
  end if;

  if not v_self
     and (new.full_name, new.directory_opt_in, new.custom, new.consent_at)
         is distinct from (old.full_name, old.directory_opt_in, old.custom, old.consent_at) then
    raise exception 'only the member or org owners/admins can change these member fields' using errcode = '42501';
  end if;

  return new;
end;
$$;

create trigger members_guard_update
  before update on membership.members
  for each row execute function membership.members_guard_update();

-- members: record every status change (and the initial status) in member_status_history.
create or replace function membership.members_record_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then
    return null;
  end if;

  select p.id into v_actor from membership.profiles p where p.id = (select auth.uid());

  insert into membership.member_status_history (org_id, member_id, from_status, to_status, reason, changed_by)
  values (
    new.org_id,
    new.id,
    case when tg_op = 'UPDATE' then old.status end,
    new.status,
    nullif(current_setting('membership.status_reason', true), ''),
    v_actor
  );
  return null;
end;
$$;

create trigger members_record_status
  after insert or update of status on membership.members
  for each row execute function membership.members_record_status();

-- =============================================================================================
-- Public view: the only way anonymous visitors read organizations.
-- Deliberately NOT security_invoker: it runs as the view owner so anon can read these columns
-- without any access to membership.organizations itself.
-- =============================================================================================
create view membership.public_organizations as
select
  o.id,
  o.slug,
  o.name,
  o.logo_path,
  o.primary_color,
  coalesce((o.settings ->> 'directory_enabled')::boolean, false) as directory_enabled
from membership.organizations o;

comment on view membership.public_organizations is 'Public (anon-readable) fields of organizations.';

-- =============================================================================================
-- Row level security
-- Officer sets used below:
--   officers  = owner, admin, treasurer
--   managers  = owner, admin              (members, levels, applications, settings)
--   finance   = owner, admin, treasurer   (invoices, payments, receipts)
-- Platform admins (membership.is_admin()) get SELECT on everything, no writes.
-- =============================================================================================

alter table membership.organizations enable row level security;
alter table membership.profiles enable row level security;
alter table membership.org_roles enable row level security;
alter table membership.membership_levels enable row level security;
alter table membership.members enable row level security;
alter table membership.member_status_history enable row level security;
alter table membership.applications enable row level security;
alter table membership.custom_fields enable row level security;
alter table membership.invoices enable row level security;
alter table membership.payments enable row level security;
alter table membership.receipts enable row level security;
alter table membership.announcements enable row level security;
alter table membership.outbox enable row level security;
alter table membership.audit_log enable row level security;
alter table membership.org_counters enable row level security;

-- organizations ------------------------------------------------------------------------------
create policy "organizations_select_member_or_platform_admin"
  on membership.organizations for select
  to authenticated
  using (membership.is_org_member(id) or (select membership.is_admin()));

-- New orgs normally come from membership.create_organization(); direct insert is platform admin only.
create policy "organizations_insert_platform_admin"
  on membership.organizations for insert
  to authenticated
  with check ((select membership.is_admin()));

create policy "organizations_update_managers"
  on membership.organizations for update
  to authenticated
  using (membership.has_org_role(id, array['owner', 'admin']))
  with check (membership.has_org_role(id, array['owner', 'admin']));

create policy "organizations_delete_owner"
  on membership.organizations for delete
  to authenticated
  using (membership.has_org_role(id, array['owner']));

-- profiles -----------------------------------------------------------------------------------
-- Visible: own profile, plus profiles linked to member/officer rows the caller can already see.
create policy "profiles_select_own_or_related"
  on membership.profiles for select
  to authenticated
  using (
    id = (select auth.uid())
    or (select membership.is_admin())
    or exists (select 1 from membership.members m where m.profile_id = profiles.id)
    or exists (select 1 from membership.org_roles r where r.profile_id = profiles.id)
  );

create policy "profiles_insert_own"
  on membership.profiles for insert
  to authenticated
  with check (id = (select auth.uid()));

create policy "profiles_update_own"
  on membership.profiles for update
  to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- org_roles ----------------------------------------------------------------------------------
create policy "org_roles_select_officers_or_own"
  on membership.org_roles for select
  to authenticated
  using (
    profile_id = (select auth.uid())
    or membership.has_org_role(org_id, array['owner', 'admin', 'treasurer'])
    or (select membership.is_admin())
  );

-- Managers manage roles; only owners can grant, change or remove the owner role.
create policy "org_roles_insert_managers"
  on membership.org_roles for insert
  to authenticated
  with check (
    membership.has_org_role(org_id, array['owner', 'admin'])
    and (role <> 'owner' or membership.has_org_role(org_id, array['owner']))
  );

create policy "org_roles_update_managers"
  on membership.org_roles for update
  to authenticated
  using (
    membership.has_org_role(org_id, array['owner', 'admin'])
    and (role <> 'owner' or membership.has_org_role(org_id, array['owner']))
  )
  with check (
    membership.has_org_role(org_id, array['owner', 'admin'])
    and (role <> 'owner' or membership.has_org_role(org_id, array['owner']))
  );

create policy "org_roles_delete_managers"
  on membership.org_roles for delete
  to authenticated
  using (
    membership.has_org_role(org_id, array['owner', 'admin'])
    and (role <> 'owner' or membership.has_org_role(org_id, array['owner']))
  );

-- membership_levels --------------------------------------------------------------------------
-- Active levels are public (the apply form lists them with their dues).
create policy "membership_levels_select_active_public"
  on membership.membership_levels for select
  to anon, authenticated
  using (active);

create policy "membership_levels_select_org"
  on membership.membership_levels for select
  to authenticated
  using (membership.is_org_member(org_id) or (select membership.is_admin()));

create policy "membership_levels_insert_managers"
  on membership.membership_levels for insert
  to authenticated
  with check (membership.has_org_role(org_id, array['owner', 'admin']));

create policy "membership_levels_update_managers"
  on membership.membership_levels for update
  to authenticated
  using (membership.has_org_role(org_id, array['owner', 'admin']))
  with check (membership.has_org_role(org_id, array['owner', 'admin']));

create policy "membership_levels_delete_managers"
  on membership.membership_levels for delete
  to authenticated
  using (membership.has_org_role(org_id, array['owner', 'admin']));

-- members ------------------------------------------------------------------------------------
create policy "members_select_officers_or_own"
  on membership.members for select
  to authenticated
  using (
    profile_id = (select auth.uid())
    or membership.has_org_role(org_id, array['owner', 'admin', 'treasurer'])
    or (select membership.is_admin())
  );

create policy "members_insert_managers"
  on membership.members for insert
  to authenticated
  with check (membership.has_org_role(org_id, array['owner', 'admin']));

-- Column limits for treasurer / self are enforced by trigger members_guard_update.
create policy "members_update_officers_or_own"
  on membership.members for update
  to authenticated
  using (
    profile_id = (select auth.uid())
    or membership.has_org_role(org_id, array['owner', 'admin', 'treasurer'])
  )
  with check (
    profile_id = (select auth.uid())
    or membership.has_org_role(org_id, array['owner', 'admin', 'treasurer'])
  );

create policy "members_delete_managers"
  on membership.members for delete
  to authenticated
  using (membership.has_org_role(org_id, array['owner', 'admin']));

-- member_status_history (read-only; written by trigger) ----------------------------------------
create policy "member_status_history_select_officers_or_own"
  on membership.member_status_history for select
  to authenticated
  using (
    membership.has_org_role(org_id, array['owner', 'admin', 'treasurer'])
    or membership.is_my_member(member_id)
    or (select membership.is_admin())
  );

-- applications -------------------------------------------------------------------------------
-- Anyone may submit an application for an active level. Clients must not ask for the row back
-- (anon has no SELECT): use `{ returning: "minimal" }` / no `.select()` after insert.
create policy "applications_insert_public"
  on membership.applications for insert
  to anon, authenticated
  with check (
    status = 'submitted'
    and reviewer_id is null
    and decided_at is null
    and notes is null
    and member_id is null
    and (profile_id is null or profile_id = (select auth.uid()))
    and exists (
      select 1
      from membership.membership_levels l
      where l.org_id = applications.org_id
        and l.id = applications.level_id
        and l.active
    )
  );

create policy "applications_insert_managers"
  on membership.applications for insert
  to authenticated
  with check (membership.has_org_role(org_id, array['owner', 'admin']));

create policy "applications_select_managers_or_own"
  on membership.applications for select
  to authenticated
  using (
    (profile_id is not null and profile_id = (select auth.uid()))
    or membership.has_org_role(org_id, array['owner', 'admin'])
    or (select membership.is_admin())
  );

create policy "applications_update_managers"
  on membership.applications for update
  to authenticated
  using (membership.has_org_role(org_id, array['owner', 'admin']))
  with check (membership.has_org_role(org_id, array['owner', 'admin']));

create policy "applications_delete_managers"
  on membership.applications for delete
  to authenticated
  using (membership.has_org_role(org_id, array['owner', 'admin']));

-- custom_fields ------------------------------------------------------------------------------
-- Field definitions (labels/options, no member data) are public so the apply form can render them.
create policy "custom_fields_select_public"
  on membership.custom_fields for select
  to anon, authenticated
  using (true);

create policy "custom_fields_insert_managers"
  on membership.custom_fields for insert
  to authenticated
  with check (membership.has_org_role(org_id, array['owner', 'admin']));

create policy "custom_fields_update_managers"
  on membership.custom_fields for update
  to authenticated
  using (membership.has_org_role(org_id, array['owner', 'admin']))
  with check (membership.has_org_role(org_id, array['owner', 'admin']));

create policy "custom_fields_delete_managers"
  on membership.custom_fields for delete
  to authenticated
  using (membership.has_org_role(org_id, array['owner', 'admin']));

-- invoices -----------------------------------------------------------------------------------
create policy "invoices_select_officers_or_own"
  on membership.invoices for select
  to authenticated
  using (
    membership.has_org_role(org_id, array['owner', 'admin', 'treasurer'])
    or membership.is_my_member(member_id)
    or (select membership.is_admin())
  );

create policy "invoices_insert_finance"
  on membership.invoices for insert
  to authenticated
  with check (membership.has_org_role(org_id, array['owner', 'admin', 'treasurer']));

create policy "invoices_update_finance"
  on membership.invoices for update
  to authenticated
  using (membership.has_org_role(org_id, array['owner', 'admin', 'treasurer']))
  with check (membership.has_org_role(org_id, array['owner', 'admin', 'treasurer']));

create policy "invoices_delete_finance"
  on membership.invoices for delete
  to authenticated
  using (membership.has_org_role(org_id, array['owner', 'admin', 'treasurer']));

-- payments -----------------------------------------------------------------------------------
create policy "payments_select_officers_or_own"
  on membership.payments for select
  to authenticated
  using (
    membership.has_org_role(org_id, array['owner', 'admin', 'treasurer'])
    or membership.is_my_invoice(invoice_id)
    or (select membership.is_admin())
  );

-- Members submit a pending payment (with proof) for their own open invoice.
create policy "payments_insert_own_pending"
  on membership.payments for insert
  to authenticated
  with check (
    status = 'pending'
    and confirmed_by is null
    and confirmed_at is null
    and membership.is_my_invoice(invoice_id)
    and exists (
      select 1
      from membership.invoices i
      where i.org_id = payments.org_id
        and i.id = payments.invoice_id
        and i.status = 'open'
    )
  );

create policy "payments_insert_finance"
  on membership.payments for insert
  to authenticated
  with check (membership.has_org_role(org_id, array['owner', 'admin', 'treasurer']));

create policy "payments_update_finance"
  on membership.payments for update
  to authenticated
  using (membership.has_org_role(org_id, array['owner', 'admin', 'treasurer']))
  with check (membership.has_org_role(org_id, array['owner', 'admin', 'treasurer']));

create policy "payments_delete_finance"
  on membership.payments for delete
  to authenticated
  using (membership.has_org_role(org_id, array['owner', 'admin', 'treasurer']));

-- receipts -----------------------------------------------------------------------------------
create policy "receipts_select_officers_or_own"
  on membership.receipts for select
  to authenticated
  using (
    membership.has_org_role(org_id, array['owner', 'admin', 'treasurer'])
    or exists (
      select 1
      from membership.payments p
      where p.id = receipts.payment_id
        and membership.is_my_invoice(p.invoice_id)
    )
    or (select membership.is_admin())
  );

create policy "receipts_insert_finance"
  on membership.receipts for insert
  to authenticated
  with check (membership.has_org_role(org_id, array['owner', 'admin', 'treasurer']));

create policy "receipts_update_finance"
  on membership.receipts for update
  to authenticated
  using (membership.has_org_role(org_id, array['owner', 'admin', 'treasurer']))
  with check (membership.has_org_role(org_id, array['owner', 'admin', 'treasurer']));

create policy "receipts_delete_finance"
  on membership.receipts for delete
  to authenticated
  using (membership.has_org_role(org_id, array['owner', 'admin', 'treasurer']));

-- announcements ------------------------------------------------------------------------------
create policy "announcements_select_managers_or_sent_to_members"
  on membership.announcements for select
  to authenticated
  using (
    membership.has_org_role(org_id, array['owner', 'admin'])
    or (sent_at is not null and membership.is_org_member(org_id))
    or (select membership.is_admin())
  );

create policy "announcements_insert_managers"
  on membership.announcements for insert
  to authenticated
  with check (membership.has_org_role(org_id, array['owner', 'admin']));

create policy "announcements_update_managers"
  on membership.announcements for update
  to authenticated
  using (membership.has_org_role(org_id, array['owner', 'admin']))
  with check (membership.has_org_role(org_id, array['owner', 'admin']));

create policy "announcements_delete_managers"
  on membership.announcements for delete
  to authenticated
  using (membership.has_org_role(org_id, array['owner', 'admin']));

-- outbox -------------------------------------------------------------------------------------
create policy "outbox_select_managers"
  on membership.outbox for select
  to authenticated
  using (membership.has_org_role(org_id, array['owner', 'admin']) or (select membership.is_admin()));

-- Any officer or member of the org may queue a (simulated) email from a server action.
create policy "outbox_insert_org_members_queued"
  on membership.outbox for insert
  to authenticated
  with check (status = 'queued' and sent_at is null and membership.is_org_member(org_id));

create policy "outbox_update_managers"
  on membership.outbox for update
  to authenticated
  using (membership.has_org_role(org_id, array['owner', 'admin']))
  with check (membership.has_org_role(org_id, array['owner', 'admin']));

create policy "outbox_delete_managers"
  on membership.outbox for delete
  to authenticated
  using (membership.has_org_role(org_id, array['owner', 'admin']));

-- audit_log (append-only) --------------------------------------------------------------------
create policy "audit_log_select_managers"
  on membership.audit_log for select
  to authenticated
  using (membership.has_org_role(org_id, array['owner', 'admin']) or (select membership.is_admin()));

create policy "audit_log_insert_self"
  on membership.audit_log for insert
  to authenticated
  with check (actor_id = (select auth.uid()) and membership.is_org_member(org_id));

-- org_counters (read-only; written by membership.next_number) --------------------------------
create policy "org_counters_select_officers"
  on membership.org_counters for select
  to authenticated
  using (
    membership.has_org_role(org_id, array['owner', 'admin', 'treasurer'])
    or (select membership.is_admin())
  );

-- =============================================================================================
-- Grants (defense in depth on top of RLS; default privileges from the init migration grant all)
-- =============================================================================================

-- Anonymous visitors: no access except the public view, active levels, field definitions and
-- inserting applications.
revoke all on
  membership.organizations,
  membership.profiles,
  membership.org_roles,
  membership.membership_levels,
  membership.members,
  membership.member_status_history,
  membership.applications,
  membership.custom_fields,
  membership.invoices,
  membership.payments,
  membership.receipts,
  membership.announcements,
  membership.outbox,
  membership.audit_log,
  membership.org_counters
from anon;

grant select on membership.membership_levels to anon;
grant select on membership.custom_fields to anon;
grant insert on membership.applications to anon;

revoke all on membership.public_organizations from anon, authenticated;
grant select on membership.public_organizations to anon, authenticated;

-- Append-only / function-written tables.
revoke insert, update, delete, truncate on membership.member_status_history from authenticated;
revoke update, delete, truncate on membership.audit_log from authenticated;
revoke insert, update, delete, truncate on membership.org_counters from authenticated;
revoke truncate on
  membership.organizations,
  membership.profiles,
  membership.org_roles,
  membership.membership_levels,
  membership.members,
  membership.applications,
  membership.custom_fields,
  membership.invoices,
  membership.payments,
  membership.receipts,
  membership.announcements,
  membership.outbox
from authenticated;

-- Functions: policy helpers are callable by everyone (they return false for anon).
revoke all on function membership.has_org_role(uuid, text[]) from public;
revoke all on function membership.is_org_member(uuid) from public;
revoke all on function membership.is_my_member(uuid) from public;
revoke all on function membership.is_my_invoice(uuid) from public;
revoke all on function membership.is_valid_status_transition(text, text) from public;
grant execute on function membership.has_org_role(uuid, text[]) to anon, authenticated, service_role;
grant execute on function membership.is_org_member(uuid) to anon, authenticated, service_role;
grant execute on function membership.is_my_member(uuid) to anon, authenticated, service_role;
grant execute on function membership.is_my_invoice(uuid) to anon, authenticated, service_role;
grant execute on function membership.is_valid_status_transition(text, text) to anon, authenticated, service_role;

-- RPCs for signed-in users only.
revoke all on function membership.next_number(uuid, text) from public, anon;
revoke all on function membership.create_organization(text, text) from public, anon;
revoke all on function membership.change_member_status(uuid, text, text) from public, anon;
revoke all on function membership.claim_my_memberships() from public, anon;
grant execute on function membership.next_number(uuid, text) to authenticated, service_role;
grant execute on function membership.create_organization(text, text) to authenticated, service_role;
grant execute on function membership.change_member_status(uuid, text, text) to authenticated, service_role;
grant execute on function membership.claim_my_memberships() to authenticated, service_role;

-- Trigger functions are never called directly.
revoke all on function membership.handle_new_auth_user() from public, anon, authenticated;
revoke all on function membership.organizations_before_write() from public, anon, authenticated;
revoke all on function membership.org_roles_keep_owner() from public, anon, authenticated;
revoke all on function membership.members_check_status_transition() from public, anon, authenticated;
revoke all on function membership.members_guard_update() from public, anon, authenticated;
revoke all on function membership.members_record_status() from public, anon, authenticated;
