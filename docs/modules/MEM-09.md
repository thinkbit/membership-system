# MEM-09 Communications

Email templates, the outbox and announcements. **No email is ever sent for real**: every email
the app produces is a row in `membership.outbox` with status `queued`, and the outbox viewer shows
it as the member would read it.

## Core (MEM-09-1)

### Screens

| Page | Who | What |
|---|---|---|
| `/o/[slug]/templates` | Owners, admins (others: 403) | Templates by name with subject, merge fields used and last change (Asia/Manila). Empty state with "Create template"; `loading.tsx`, `error.tsx`. |
| `/o/[slug]/templates/new` | Owners, admins | Name, subject and email text, a list of merge fields, and a live preview filled with example values (₱1,500.00, 31 Dec 2026). |
| `/o/[slug]/templates/[templateId]` | Owners, admins | Edit the template; **Queue for a member** (pick a member, one queued outbox row, link to it); **Delete template** (confirmation dialog). |
| `/o/[slug]/outbox` | Owners, admins, platform admins (read-only). Treasurers and members: 403 | Every email of the org, newest first: recipient, subject, template, status ("Queued (simulated)") and time (Asia/Manila). Filter by recipient and status, 25 per page, cards on phones. States that the emails are simulated. |
| `/o/[slug]/outbox/[outboxId]` | Same | The email rendered as plain text: To, template, queued time, subject and text. |
| `/admin/outbox` | Platform admins | Queued and total emails per organization, linking to each org's outbox. |

The org header shows **Email templates** (owners, admins) and **Outbox** (owners, admins, platform admins).

### Merge fields

Templates are plain text. Merge fields are written in double braces, spaces allowed (`{{ name }}`):

| Field | Value for a member |
|---|---|
| `{{name}}` | The member's full name |
| `{{level}}` | Their membership level |
| `{{expiry}}` | Their expiry date, written `31 Dec 2026` |
| `{{amount}}` | Their latest open invoice, else the level's dues, written `₱1,500.00` |
| `{{org}}` | The organization's name |

- Any other field (for example `{{tin}}`) is refused when saving, with the message "Unknown merge field {{tin}}. Use only {{name}}, {{level}}, {{expiry}}, {{amount}} and {{org}}." The server action checks it with zod (`parseTemplateInput`) and a CHECK constraint refuses it in the database too.
- A missing value (no expiry date for a lifetime member) is shown as `—`.
- Rendering is one left-to-right pass: a value that itself contains `{{level}}` is not filled again. HTML in a template or a member's name stays text; every screen shows emails as text, never as HTML.
- TypeScript and SQL implement the same rules (keep them in sync): `src/lib/domain/email-template.ts` (`MERGE_FIELDS`, `findUnknownMergeFields`, `renderMergeFields`) and `membership.email_merge_field_names()`, `email_template_unknown_fields()`, `render_merge_fields()`.

### The outbox

- Every outbox row is written as `queued` and nothing changes it to `sent`: there is no mail sender.
- Rows from templates (`template = 'org.template'`), announcements and renewal reminders carry `subject` and `text` in the payload. Older rows (application and payment notices, officer invitations) are shown with their template's name as subject and their fields in plain words (`src/lib/domain/outbox.ts`, `outboxEmail()`).
- Who reads it (RLS, unchanged): owners and admins of the org and platform admins. Direct inserts: officers only, `queued` only; members never (their emails are written by SECURITY DEFINER functions that take the address from the database).

### Database

Migration `20261216051800_communications_core.sql`:

| Object | Purpose / access |
|---|---|
| `email_templates` | `id, org_id, name, subject, body, created_by, created_at, updated_at`. Name unique per org (any case), subject one line ≤ 200, body ≤ 10,000, only known merge fields. Owners/admins read and write; platform admins read; anon nothing. An update cannot move a template to another org. |
| `email_merge_field_names()`, `email_template_unknown_fields(text)`, `render_merge_fields(text, jsonb)` | Pure helpers (see above). |
| `member_merge_values(org, member)` | Internal (service role only): the five values for one member. |
| `queue_template_email(p_template, p_member) → uuid` | Owner/admin of the template's org: renders it for one member of the **same** org and inserts one queued outbox row to the member's own email; audit row `template.email_queued`. 42501 for anyone else (or an unknown template), P0002 for a member of another org. |

Server actions (`src/app/(app)/o/[slug]/templates/actions.ts`): `saveTemplate`, `deleteTemplate`, `sendTemplateToMember`. Each checks the session and owner/admin role of the org from the slug (403 otherwise), validates every input with zod, and returns plain messages without database details. Template changes are audited (`email_template.create/update/delete`).

### Tests

- `supabase/tests/communications_core.test.sql`: rendering (same cases as the unit tests, plus backslashes and `&`), unknown-field detection, the CHECK constraints, duplicate names, RLS for owners, Org B admin, treasurer, member, platform admin and anon, and `queue_template_email()` (recipient from the member row, rendered subject/text with ₱ and plain date, open invoice vs level dues, audit row, refusals).
- Vitest: `src/lib/domain/email-template.test.ts` (rendering including missing values, unknown fields, form validation, roles), `src/lib/domain/outbox.test.ts` (preview text, labels, Manila time "15 Dec 2026, 9:00 AM", URL filters), `src/app/(app)/o/[slug]/templates/actions.test.ts` (403 for treasurer/member/platform admin/outsider, org from the slug only, `{{tin}}` refused, no address taken from the request, error messages).
- Playwright: `e2e/communications-core.spec.ts` (create a template, `{{tin}}` refused, queue it for a member, read it in the outbox with ₱1,500.00 and 31 Dec 2026).

## Complete (MEM-09-2)

### Screens

| Page | Who | What |
|---|---|---|
| `/o/[slug]/announcements` | Owners, admins (others: 403) | **Drafts** (subject, segment, created) and the **sent log**: sent time (Asia/Manila), subject, segment in words ("Level: Gold · Status: Active · Batch: 2010", or "All current members") and recipient count. Cards on phones, a table from `md`. Empty states for both; `loading.tsx`, `error.tsx`. |
| `/o/[slug]/announcements/new` | Owners, admins | Subject, text (plain, same merge fields as templates) and the segment: levels (checkboxes), statuses (checkboxes) and batch (picker of the org's batches). **Recipients: N members** updates as you pick. **Save draft**, or **Send to N members** (confirmation dialog). Send is disabled when the segment has 0 members. |
| `/o/[slug]/announcements/[id]` | Owners, admins | A draft: the same form (Save changes / Send) and **Delete draft**. A sent announcement: read-only (sent time, segment, recipients, text). |
| `/announcements` (member portal, sidebar "Announcements") | Signed-in members | Announcements they received, newest first, with the organization, sent time and the text as written for them. Drafts and announcements for other segments never show. Empty state, `loading.tsx`, `error.tsx`. |

### Segments

`announcements.segment` = `{"level_ids": [...], "statuses": [...], "batch": "2010"}`; every part is optional:

- no levels: every level; no statuses: every status except **rejected** and **archived**; no batch: every batch (compared trimmed and case-insensitively);
- the count before sending is `countSegment()` in `src/lib/domain/announcement.ts` over the org's members (status, level and batch only are sent to the browser); the database sends with `membership.segment_member_ids()`, the same rule (SQL tests run the same cases as the unit tests).

### Sending

`saveAnnouncement()` (server action) checks owner/admin (403 otherwise), validates subject, text, level ids (must be the org's), statuses and batch with zod, saves the draft and, for **Send**, calls `rpc("send_announcement")`:

- locks the announcement; refuses one already sent (`55000`), a level of another org (`22023`) and a segment with no members (`22023`, hint `no_recipients`; the draft stays a draft);
- per member in the segment: one `queued` outbox row (`template = 'announcement'`, address from the member row, `subject`/`text` rendered for that member) and one `announcement_recipients` row;
- then sets `sent_at`, `sent_by`, `recipient_count` and writes the audit row `announcement.send`.

The new-announcement page creates the announcement id before the form is shown, so submitting the same form twice saves and sends **one** announcement, and the second send is refused: the outbox rows are never doubled.

### Database

Migration `20261216053454_communications_announcements.sql`:

| Object | Purpose / access |
|---|---|
| `announcements` (changed) | New `recipient_count`, `sent_by`. Subject one line, body ≤ 10,000, only known merge fields (`NOT VALID`: new and changed rows). Clients may insert only `id, org_id, subject, body, segment, created_by` and update only `subject, body, segment` (column grants); a sent announcement cannot be changed (trigger, `55000`) or deleted (policy). Members now read a sent announcement only if they received it. |
| `announcement_recipients` | `(announcement_id, member_id)` primary key, `outbox_id`, `subject`, `text`. Owners/admins and platform admins read the org's rows; a member reads their own; nobody writes directly. |
| `announcement_segment_statuses(jsonb)`, `segment_member_ids(org, jsonb)`, `assert_segment_levels(org, jsonb)` | Segment rules (the last two internal). |
| `is_announcement_recipient(announcement)` | RLS helper: the signed-in user has a member row that received it. |
| `send_announcement(p_announcement) → integer` | See "Sending". |

Seeded sample announcements (sent before this module) have no recipient rows and no count ("—" in the sent log).

### Tests

- `supabase/tests/communications_announcements.test.sql` (50 checks): the segment filter with the unit-test fixtures, drafts (column grants, unknown merge field), who may send (treasurer, Org B admin, member, platform admin, anon refused), one outbox and recipient row per member with rendered text, a second send refused without new rows, 0 recipients and another org's level refused without writes, a sent announcement cannot be edited or deleted, members see only what they received (never drafts), recipient rows are private.
- Vitest: `src/lib/domain/announcement.test.ts` (segment filter by level, status, batch and combined, 0 recipients, JSON round trip, descriptions, form validation).
- Playwright: `e2e/communications-announcements.spec.ts`: an owner sends to a 3-member level (count 3 before sending, a 0-member segment disables Send), the sent log shows it, exactly 3 queued outbox rows (also after a second send), a Gold member reads it in the portal and the Silver member does not.

## Test (MEM-09-3)

Security and correctness tests for the whole module, plus one fix they found.

### Fix

| Problem | Fix | Test that fails without it |
|---|---|---|
| A batch segment typed with a tab or line break ("2010\t") counted members in the editor (TypeScript trims all whitespace) but matched nobody when sent (SQL `btrim()` trimmed only spaces), so Send was refused with "no recipients". | Migration `20261216055011_communications_test_fixes.sql`: `segment_member_ids()` trims spaces, tabs and line breaks like the editor. | `communications_security.test.sql` section 5; `announcement.test.ts` "trims tabs and line breaks in batches too". |

### What is covered

| Done-when | Where |
|---|---|
| Template rendering and segment filter | `src/lib/domain/email-template.test.ts`, `src/lib/domain/announcement.test.ts` (Vitest); `communications_core.test.sql` and `communications_announcements.test.sql` check that SQL renders and filters the same way. |
| Org A admin cannot read or write Org B templates, announcements or outbox | `supabase/tests/communications_security.test.sql` section 1 (reads return 0 rows; updates/deletes touch 0 rows; queue and send RPCs refused with `42501`). |
| Members cannot read the outbox or unsent announcements | `communications_security.test.sql` sections 1–2. |
| Treasurers cannot create announcements or templates | `communications_security.test.sql` section 2; `announcements/actions.test.ts` and `templates/actions.test.ts` (403, nothing written). |
| Platform admins read the outbox but cannot change it | `communications_security.test.sql` section 3 (insert/update/delete/send refused). |
| A member cannot queue an email to any address | `communications_security.test.sql` section 4 (direct outbox insert refused, `queue_template_email` refused). |
| Owner/admin checks, other orgs' level ids refused, 403 for member and treasurer | `src/app/(app)/o/[slug]/communications-access.test.ts` (every Communications page: 403 before any read; 404 outside the org), `announcements/actions.test.ts`, `templates/actions.test.ts`. |
| Sending the same announcement twice does not double the outbox | `announcements/actions.test.ts` (second submit: "already sent", one RPC), `communications_announcements.test.sql` (second send refused, no new rows), `e2e/communications-announcements.spec.ts` (still 3 rows). |
| HTML and script show as plain text | `src/components/communications/email-preview.test.tsx` (template preview / outbox viewer component and the member portal page). |
| Send to a 3-member level | `e2e/communications-announcements.spec.ts` (count 3, 3 outbox rows). |

### Known limits

- Treasurers can still insert `queued` outbox rows directly: the foundation outbox policy allows officers (owner, admin, treasurer) to queue emails for MEM-07 dues reminders. Members and platform admins cannot.

## Polish (MEM-09-4)

- **Merge-field picker** (`src/components/communications/merge-field-picker.tsx`): a group labelled "Insert a merge field" under the template text and the announcement text. Each button (`{{name}} Member's name`, ...) inserts the field at the cursor (replacing a selection), keeps focus in the text and updates the live preview; Ctrl+Z undoes it. Buttons work with Tab, Enter and Space. Typing the field still works. The announcement editor has no live preview (the recipient count updates instead).
- **Simulated emails**: the outbox (and the platform admin outbox) says "These emails are simulated and never sent."; the email preview says it was never sent to a real inbox. A row marked sent shows "Marked sent at".
- **Times**: sent log, drafts, outbox list and email preview show Asia/Manila time written out, for example "15 Dec 2026, 9:00 AM" (`formatManilaDateTime`).
- **375 px**: the outbox is a list of cards below 768 px; the preview wraps long words and addresses (`overflow-wrap: anywhere`), so nothing scrolls sideways.
- **Checks**: `e2e/communications-polish.spec.ts` runs axe (WCAG 2.2 A/AA and best practices, serious and critical must be 0) at 375 px and 1440 px in light and dark mode on the template editor (new and edit), templates list, announcement editor, sent log, announcement page, outbox list and email preview; uses the picker by mouse and keyboard on both forms; checks no sideways scrolling at 375 px (long unbroken subject and long address) and the Manila time format.
