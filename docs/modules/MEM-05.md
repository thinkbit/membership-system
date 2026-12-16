# MEM-05 Member records

- `/o/[slug]/members` is the members table for org owners, admins and treasurers (platform admins read-only; members get 403). Columns: member number, name, email, level, status, expiry date.
- Search (name, email or member number, case-insensitive "contains"), status and level filters, sorting (name, member number, expiry date; blanks last) and 25-row pages with the total count all live in the URL (`?q=&status=&level=&sort=&dir=&page=`). The server validates every param with `parseMemberListParams()` in `src/lib/domain/member-list.ts` (bad values fall back to defaults) and strips search text to letters, digits, space and `@ . - + '`, so it can never act as a wildcard or a PostgREST filter.
- `/o/[slug]/members/[id]` is the member detail page. It loads the member by org id **and** member id, so another org's member id (or a malformed one) shows the same 404.
- `/admin/members` lists every org with its member count for platform admins, linking to each org's table.
- Migration `20261209054600_members_table_search.sql` adds `pg_trgm` (schema `extensions`) trigram indexes for search and an `(org_id, full_name, id)` index for the default sort. No new tables; the existing `members` RLS applies.
- `supabase/seeds/members_bulk.sql` (run by `npm run db:reset` after `seed.sql`) adds 1,200 fake members to Sample Alumni Association (about 1,235 in total), to check that the table stays fast.

## Stage 2: Complete (MEM-05-2)

### Screens
- **Members table** (`/o/[slug]/members`): "Import CSV" (owners, admins) and "Export CSV" (owners, admins, treasurers) next to the title. Empty states for no members (with an import button for owners/admins) and for no search results; `loading.tsx` (table skeleton) and `error.tsx` ("Try again"); a load failure inside the page shows an error notice with "Try again". A failed export comes back to the same view with "We could not export the members".
- **Member detail** (`/o/[slug]/members/[id]`): "Edit member" for officers, a saved notice, and a **status history** timeline (newest first): date and time (Asia/Manila), old and new status, reason, and who made the change ("System (automatic)" for jobs, "A former officer" when the profile is no longer visible).
- **Edit member** (`/o/[slug]/members/[id]/edit`): owners and admins edit name, email, level and batch (`saveMemberDetails`) and status and dates (`saveMemberStatus`). Treasurers see only the status and dates form. Platform admins and members get 403. The status list offers only the current status and the lifecycle's next steps; a status change needs a reason (max 500 characters), and the expiry date cannot be before the joined date.
- **Import** (`/o/[slug]/members/import`): upload a CSV (max **1 MB**, **1,000 rows**, UTF-8). Columns: `full_name`, `email`, `level` (required), `batch`, `status` (Active, Grace period, Lapsed, Suspended, Archived; empty = Active), `joined_on`, `expires_on` (YYYY-MM-DD). The export's headers are accepted too, so an exported file can be imported again. A template is at `/o/[slug]/members/import/template`. The report lists every problem by spreadsheet row ("Row 4: email is missing"; the header is row 1); only valid rows are imported. **Duplicates**: an email already in the org (any case), or an email on more than one row of the file (all those rows), is flagged and not imported.
- **Export** (`/o/[slug]/members/export?q=&status=&level=&sort=&dir=`): route handler; exactly the members matching the table's search and filters (all pages, table order, up to 20,000). Columns: Member no., Name, Email, Level, Status, Batch, Joined, Expires. UTF-8 with BOM. Cells starting with `=`, `+`, `-`, `@`, tab or CR get a leading apostrophe (formula injection); the import removes it again.

### Code
- `src/lib/domain/csv.ts` (parse/escape), `member-import.ts` (file and row checks, duplicates, report), `member-edit.ts` (who may edit what, zod schemas), `member-export.ts`, `member-history.ts`; unit tests next to each.
- `src/app/(app)/o/[slug]/members/actions.ts`: every action checks the role (`forbidden()` otherwise), takes the org id from the slug lookup, validates input with zod; `actions.test.ts` calls them as crafted requests.

### Database (migration `20261215182940_member_records_complete.sql`, no new tables)
- `membership.update_member_membership(p_org, p_member, p_status, p_reason, p_joined_on, p_expires_on)`: SECURITY DEFINER, owner/admin/treasurer of the org only. Lifecycle check (23514, hint `invalid_transition`), reason required when the status changes (hint `reason_required`), dates order (hint `dates_order`), gives a member number when the new status needs one. The reason reaches `member_status_history` through the existing trigger.
- `membership.import_members(p_org, p_rows)`: SECURITY DEFINER, owner/admin only, max 1,000 rows (54000). Each row is its own sub-transaction; existing emails are reported as `duplicate`; member numbers come from the org counter (`SAA-00042`); history reason "Imported from CSV". Name, email, level and batch edits are plain updates under the existing RLS and `members_guard_update` (treasurers refused). Audit rows come from the existing `members_audit` trigger.

## SQL tests

- `members_table.test.sql`: members table access (officers of the org only, another org's member id is not found), search and filters, and that each page query takes under 1 second with 1,235 members. It loads `supabase/seeds/members_bulk.sql` itself.
- `member_records_complete.test.sql`: import (owner only, duplicates by email in any case, bad rows reported while the rest import, history row with importer, 1,000-row cap) and status/dates changes (treasurer allowed, invalid transitions, missing reason, bad dates refused, other orgs and members refused, treasurer still cannot edit name/email/batch, member number assigned on activation).
