# MEM-05 Member records

- `/o/[slug]/members` is the members table for org owners, admins and treasurers (platform admins read-only; members get 403). Columns: member number, name, email, level, status, expiry date.
- Search (name, email or member number, case-insensitive "contains"), status and level filters, sorting (name, member number, expiry date; blanks last) and 25-row pages with the total count all live in the URL (`?q=&status=&level=&sort=&dir=&page=`). The server validates every param with `parseMemberListParams()` in `src/lib/domain/member-list.ts` (bad values fall back to defaults) and strips search text to letters, digits, space and `@ . - + '`, so it can never act as a wildcard or a PostgREST filter.
- `/o/[slug]/members/[id]` is the member detail page. It loads the member by org id **and** member id, so another org's member id (or a malformed one) shows the same 404.
- `/admin/members` lists every org with its member count for platform admins, linking to each org's table.
- Migration `20261209054600_members_table_search.sql` adds `pg_trgm` (schema `extensions`) trigram indexes for search and an `(org_id, full_name, id)` index for the default sort. No new tables; the existing `members` RLS applies.
- `supabase/seeds/members_bulk.sql` (run by `npm run db:reset` after `seed.sql`) adds 1,200 fake members to Sample Alumni Association (about 1,235 in total), to check that the table stays fast.

## SQL tests

- `members_table.test.sql`: members table access (officers of the org only, another org's member id is not found), search and filters, and that each page query takes under 1 second with 1,235 members. It loads `supabase/seeds/members_bulk.sql` itself.
