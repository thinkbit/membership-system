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
