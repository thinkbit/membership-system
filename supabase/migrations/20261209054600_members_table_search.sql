-- MEM-05-1: members table search, filters, sorting and paging stay fast at 1,000+ members per org.
--
-- No new tables: the admin members table reads membership.members, whose RLS policies (from
-- 20261207010000_data_foundation.sql) already limit SELECT to the org's officers (owner, admin,
-- treasurer), the member's own row and read-only platform admins.
--
-- Existing indexes already cover the status filter (org_id, status), level filter (org_id, level_id),
-- expiry sort (org_id, expires_on), member number sort/lookup (unique org_id, member_no) and email
-- lookup (unique org_id, lower(email)). This migration adds:
--   * a btree index for the default sort (name, then id as the stable tie-breaker);
--   * trigram indexes so "contains" search (ILIKE '%text%') on name, email and member number can
--     use an index instead of scanning every member row.

create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;

create index if not exists members_org_full_name_idx
  on membership.members (org_id, full_name, id);

create index if not exists members_full_name_trgm_idx
  on membership.members using gin (full_name extensions.gin_trgm_ops);
create index if not exists members_email_trgm_idx
  on membership.members using gin (email extensions.gin_trgm_ops);
create index if not exists members_member_no_trgm_idx
  on membership.members using gin (member_no extensions.gin_trgm_ops);

comment on index membership.members_org_full_name_idx is
  'Members table default sort (MEM-05): name, then id for stable pagination.';
comment on index membership.members_full_name_trgm_idx is
  'Members table search (MEM-05): ILIKE ''%text%'' on full_name.';
