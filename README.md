# Membership System

Multi-tenant membership platform for Philippine clubs and alumni groups: applications, membership levels, dues, renewals, payments and a member directory. Every organization's data is isolated by `org_id` + RLS. See [SCOPE.md](SCOPE.md) for the product scope and [CLAUDE.md](CLAUDE.md) for code conventions.

Stack: Next.js 16 (App Router) · TypeScript · Tailwind v4 · shadcn/ui · Supabase (schema `membership`) · Vitest · Netlify.

## Local setup (about 15 minutes, no cloud account needed)

Everything runs on your laptop: the app, and a full local Supabase (Postgres, Auth, Storage, Studio, and a mail catcher), loaded with this repo's migrations and fake seed data.

Requirements: Node 22 (`nvm use`), npm, and Docker Desktop or Rancher Desktop, running.

```bash
npm ci
npm run db:start             # first run downloads the Supabase images (a few minutes); applies migrations + seed.sql
npm run db:status            # prints the API URL and the anon (publishable) key
cp .env.example .env.local   # paste the anon key into NEXT_PUBLIC_SUPABASE_ANON_KEY
npm run dev                  # http://localhost:3001
```

| Local service | URL |
|---|---|
| App | http://localhost:3001 |
| Supabase API | http://127.0.0.1:54421 |
| Studio (tables, SQL editor) | http://127.0.0.1:54423 |
| Mailpit (sign-in codes land here) | http://127.0.0.1:54424 |

**Signing in locally:** enter your work email on `/login`, open Mailpit, and type the 6-digit code. No real email is sent. Google sign-in is not set up locally.

`.env.local`:

| Variable | Local value |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `http://127.0.0.1:54421` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | The anon (publishable) key from `npm run db:status` (a local-only key, safe for your machine only) |
| `ALLOWED_EMAIL_DOMAIN` | Your company email domain, e.g. `example.com`. Only these addresses can sign in. |
| `NEXT_PUBLIC_SITE_URL` | `http://localhost:3001` |
| `RENEWALS_JOB_SECRET` | Server-only (MEM-07-3). Any random string of 32+ characters (`openssl rand -hex 32`); the renewal job route `POST /api/jobs/renewals` answers 401 without it. Details: `docs/modules/MEM-07.md` |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only (MEM-07-3). The service role key from `npm run db:status`; only the renewal job route uses it. Never prefix it with `NEXT_PUBLIC_` |

Useful commands: `npm run db:reset` (wipe and reload migrations + seed after you add a migration), `npm run db:stop` (free memory when you're done).
Both apps can run at the same time: Networking uses ports 3000 and 543xx, Membership uses 3001 and 544xx.
Never commit `.env.local` or paste keys into chat, issues or code. Your local database is yours: only the organizer applies migrations to the shared project.

## Scripts

| Command | Does |
|---|---|
| `npm run dev` | Dev server |
| `npm run lint` | ESLint |
| `npm run typecheck` | Generates Next route types, then `tsc --noEmit` |
| `npm test` | Vitest unit tests |
| `npm run test:e2e` | Playwright end-to-end tests in `e2e/` (needs the local stack, see "End-to-end tests") |
| `npm run build` / `npm start` | Production build / serve |

Run `npm run lint && npm run typecheck && npm test && npm run build` before every PR (CI runs the same).

## Supabase setup (organizer, once per project)

The team shares one Supabase project; this app uses the `membership` schema.

1. **Apply the migrations** in `supabase/migrations/` in filename order: paste each file into Supabase → SQL Editor and run it, or use the CLI:
   `npx supabase init` (creates `supabase/config.toml` only), `npx supabase link --project-ref <ref>`, `npx supabase db push`.
2. **Expose the schema** (required, otherwise every query fails with "Invalid schema"): Project Settings → API (Data API) → **Exposed schemas** → add `membership` → Save.
3. **Google provider:** Authentication → Sign In / Providers → Google → enable, paste the Google OAuth Client ID and Secret (see below).
4. **Redirect URLs:** Authentication → URL Configuration:
   - Site URL: `https://thinkbit-membership.netlify.app` (one shared Supabase project; set once)
   - Redirect URLs: `https://thinkbit-membership.netlify.app/**`, `https://thinkbit-networking.netlify.app/**`, `https://deploy-preview-*--thinkbit-membership.netlify.app/**`, `https://deploy-preview-*--thinkbit-networking.netlify.app/**`, `http://localhost:3000/**`, `http://localhost:3001/**`
5. **First admin:** sign in once with Google, then run in the SQL Editor:
   ```sql
   insert into membership.user_roles (user_id, role)
   select id, 'admin' from auth.users where email = 'you@example.com'
   on conflict (user_id) do update set role = excluded.role;
   ```
   Everyone else is a `member` until an admin changes their row.

6. **Seed data (local only):** `npx supabase db reset` applies the migrations and `supabase/seed.sql` (2 fake orgs, ~60 fake members, invoices, payments) and `supabase/seeds/members_bulk.sql` (1,200 more fake members in the first org). Never run the seed against production.
7. **Become an org officer:** `user_roles.admin` above is the *platform* admin (read-only across all orgs). To manage an org, add yourself to `org_roles`:
   ```sql
   insert into membership.org_roles (org_id, profile_id, role)
   select 'a0000000-0000-4000-8000-000000000001', id, 'owner' from auth.users where email = 'you@example.com';
   ```
   Signed-in users can also create their own org with `select membership.create_organization('my-club', 'My Club');` (they become its owner).

### Google Cloud OAuth client

Google Cloud Console → APIs & Services → Credentials → Create OAuth client ID → *Web application*:
- Authorized redirect URI: `https://<project-ref>.supabase.co/auth/v1/callback`
- OAuth consent screen: User type **Internal** (limits sign-in to your Workspace).

Copy the Client ID and Secret into the Supabase Google provider settings, not into this repo.

## Data model

Multi-tenant: every org's data is isolated by `org_id` + RLS. All tables are in schema `membership`. Migrations are in `supabase/migrations/` and apply in file-name order; the first three set up the platform `user_roles`, the data model below, and the outbox/audit log hardening, invoice uniqueness and Storage policies. Each later migration's header comment says what it adds, and its module's notes in `docs/modules/` describe it. Types: `src/lib/supabase/types.ts`. Money is integer **centavos**.

| Table | Purpose |
|---|---|
| `organizations` | Tenant (club / alumni group): `slug`, `name`, `logo_path`, `primary_color`, `settings` jsonb (`membership_year` calendar/anniversary, `grace_days`, `directory_enabled`, `plan`) |
| `profiles` | One per auth user (`id = auth.users.id`), auto-created on sign-up. Not org-scoped |
| `org_roles` | Org officers: `owner`, `admin`, `treasurer` (unique per org + profile) |
| `membership_levels` | Levels/tiers: dues (centavos), period year/month/lifetime, approval auto/review, `max_members`, `sort_order` (join page order), `active` (`false` = archived). Names are unique per org ignoring case. Levels are never deleted: archive them |
| `members` | Membership in an org: `member_no`, level, status, `joined_on`/`expires_on`, directory opt-in, `batch`, `custom` jsonb, `profile_id` (null until claimed) |
| `member_status_history` | Every status change (written by trigger; read-only) |
| `applications` | Public apply form submissions (anon may insert), review status/notes |
| `custom_fields` | Per-org extra fields (text/choice/date/file); values in `members.custom` keyed by field id |
| `invoices` | Dues invoices: `invoice_no`, amount, period, status open/paid/waived/void. At most one live (`open`/`paid`) invoice per member per `period_start` (unique partial index `invoices_one_live_per_member_period`); void or waive the old one before re-issuing |
| `payments` | GCash/bank/cash payments with proof (`proof_path` = object path in bucket `payment-proofs`); pending → confirmed/rejected by treasurer or admin |
| `receipts` | One per confirmed payment (`receipt_no`, PDF path) |
| `announcements` | Messages to member segments (scheduled/sent) |
| `outbox` | Simulated email queue. **Nothing ever sends real email.** Only org officers (owner/admin/treasurer) insert directly (status `queued`). Emails triggered by a member (application received, proof submitted, ...) are written by server code or a SECURITY DEFINER function that takes the recipient from the database, never from user input |
| `audit_log` | Append-only actor/action/before/after log. No client insert/update/delete: write only with `log_audit()`, which sets `actor_id` from `auth.uid()` |
| `org_counters` | Per-org sequences for `member_no`, `invoice_no`, `receipt_no` |
| `user_roles` | Platform admins (unchanged from the init migration) |

View `public_organizations`: the public (anon) fields of organizations.

Member lifecycle (enforced in the DB and in `src/lib/domain/member-status.ts`): `applied → pending_payment | rejected`, `pending_payment → active`, `active → grace | suspended | archived`, `grace → active | lapsed`, `lapsed → active | archived`, `suspended → active | archived`.

Functions (call with `supabase.rpc(...)`):

| Function | Use |
|---|---|
| `has_org_role(org, roles[])`, `is_org_member(org)`, `is_my_member(member)`, `is_my_invoice(invoice)` | RLS helpers (SECURITY DEFINER) |
| `is_admin()` | Platform admin check |
| `next_number(org, counter)` | Atomic next `member_no` / `invoice_no` / `receipt_no` value (officers only) |
| `change_member_status(member, new_status, reason)` | Status change with a reason in the history |
| `create_organization(org_slug, org_name)` | New org owned by the caller (max 5 created per user, else SQLSTATE 54000) |
| `claim_my_memberships()` | Links member rows whose email matches the caller's confirmed email |
| `log_audit(org_id, action, target_table, target_id, before, after)` | The only way to write `audit_log`; returns the row id. Officers may log anything in their org; members only actions on their own member row (`target_table = 'members'`) or own payments (`'payments'`). Called without a user (service role) it logs a system action with `actor_id` null |
| `is_my_member_in_org(org, member)`, `try_uuid(text)` | Storage policy helpers (member row belongs to the caller **and** to that org; safe text→uuid cast) |
| `set_level_order(org, level_ids[])` | Owner/admin: sets every level's `sort_order` from the array position (must list every level of the org once) |
| `is_level_seat_status(status)` | True for statuses that take a seat on a level (`pending_payment`, `active`, `grace`, `suspended`) |

Access (RLS): officers manage their own org (owner: everything; admin: everything except owner roles, finance included; treasurer: invoices/payments/receipts plus member status/dates). Members read their own member row, invoices, payments, receipts and sent announcements, and may submit pending payments for their own open invoices. Only officers queue outbox rows directly; nobody writes `audit_log` except through `log_audit()`. Anonymous visitors only read `public_organizations`, active levels and custom field definitions, and insert applications. Platform admins can read everything.

### Storage buckets

Created by `20261207020000_foundation_fixes.sql`. Paths always start with the org id; policies on `storage.objects` check them with `storage.foldername(name)`, so a wrong or malformed path is simply denied. Store the object path (without the bucket name) in the matching column.

| Bucket | Public | Limit / types | Path | Read | Write |
|---|---|---|---|---|---|
| `org-logos` | yes | 2 MB, jpg/png/webp | `<org_id>/<file>` | anyone | org owner/admin (insert, update, delete) |
| `member-photos` | no | 2 MB, jpg/png/webp | `<org_id>/<member_id>/<file>` | the member, officers of that org | the member (insert, update, delete) |
| `payment-proofs` | no | 5 MB, jpg/png/pdf | `<org_id>/<member_id>/<file>` | the member, officers of that org | the member (insert only; no overwrite/delete, upload a new file) |
| `custom-field-files` | no | 5 MB, jpg/png/webp/pdf | `<org_id>/<member_id>/<file>` | the member, officers of that org | the member (insert only) |

"The member" means the caller's claimed member row (`members.profile_id = auth.uid()`) **in that org** (`is_my_member_in_org`). Officers are owner/admin/treasurer; platform admins can read private buckets but never write. Use unique file names (e.g. a uuid) so uploads never need to overwrite. Files from the public apply form (no member row yet) are uploaded by server code with the service role. `organizations.logo_path`, `profiles.photo_path` and `payments.proof_path` hold these object paths.

## Module notes

Each module documents its screens, rules, tables, functions and SQL tests in its own file, `docs/modules/<KEY>.md` (for example `docs/modules/MEM-03.md`). When you work on a module, add to or edit only that module's file; don't add module sections to this README.

### Organizations & onboarding (MEM-01)

Full details (screens, rules, functions, SQL tests, security check): `docs/modules/MEM-01.md`.

- **Org sign-up** `/o/new` (any signed-in user, at most 5 organizations per account): enter the organization name; the **web address** is suggested from it (`/o/<web address>`, 3 to 63 lowercase letters, numbers and hyphens; words such as `new` or `admin` are reserved) and cannot be changed later. A taken one shows "This web address is already taken. Choose another one." and nothing is created. The creator becomes the owner and, as an officer, sets up two-step verification before the next step.
- **Setup wizard** (4 steps, "Step 2 of 4" progress at the top): 1 details (`/o/new`), 2 branding (logo and brand colour, with a header preview), 3 membership year (calendar year or anniversary) and grace period (0 to 365 days), 4 officer invites. Steps 2 to 4 are `/o/<slug>/setup?step=2|3|4`; steps 2 and 3 have **Skip for now**, step 4 **Skip and finish** (or **Finish setup** once someone is invited), and everything can be changed later in Settings. Finishing opens the org dashboard `/o/<slug>/dashboard`. Every field has a visible label and the whole wizard works by keyboard (Tab, arrow keys for the choices, Enter to submit) with a visible focus ring.
- **Officer invites** (wizard step 4 and Settings → Officers; owners and admins): invite an **Admin** or **Treasurer** by email. Only addresses that can sign in (`ALLOWED_EMAIL_DOMAIN`) are accepted. The invitation is queued in the outbox (no real email is sent), is listed under **Pending invitations**, and becomes the officer role when that person signs in with the invited address.
- **Settings** `/o/<slug>/settings` (owners and admins; everyone else gets 403): name and branding (logo: JPG, PNG or WebP up to 2 MB, checked by its bytes on the server; brand colour as `#RRGGBB`, empty for the default), membership year and grace period, member directory on or off, current officers and invitations. Saving shows a "saved" message; errors appear under each field in plain words. The plan (`settings.plan`) cannot be changed from the app: the database refuses it for owners and admins.
- **Org switcher** (the button next to the app name in the header): lists the organizations you belong to, with your role, plus **Create organization**. Screen readers hear "Switch organization, current: <org>"; in the menu the current org is marked "(current organization)". It opens with Enter, Space or the arrow keys, moves with the arrow keys, opens the chosen org's dashboard with Enter and closes with Escape, returning focus to the button.
- **Public landing page** `/o/<slug>` (no sign-in): the org's name, logo and brand colour, a **Join <org>** button to the join form and a sign-in link (members and officers of the org see **Open dashboard**). It shows nothing about members, officers, finance or settings; an unknown address is a 404.
- **Accessibility checks** (MEM-01-4): `e2e/org-onboarding-a11y.spec.ts` runs axe (WCAG 2.2 A/AA and best practices) on every wizard step, the settings page, the open org switcher and the public landing page, including their error states, at 375 px and 1440 px, and checks that nothing scrolls sideways or cuts off a button. It reported no critical or serious issues.

### Membership levels (MEM-03)

Full details (screens, rules, functions, SQL tests): `docs/modules/MEM-03.md`.

- **Levels** `/o/<slug>/levels`: owners and admins create, edit, reorder and archive levels; treasurers and platform admins see them read-only, members see only active levels. On phones the list shows one card per level; from 768 px up it is a table.
- **Dues:** typed in pesos in a field with a ₱ prefix, with or without thousands commas (`1,500.50`, `500`, `0` for a free level), at most two decimals, up to ₱10,000,000.00. They are stored as integer centavos and always shown with two decimals (`₱1,500.50`), on the list, the edit form (tidied on leaving the field), the join pages and the review queue.
- **Billing period ("How often members pay"):** *Every year*, *Every month* or *Once (lifetime)*. Lifetime levels are never renewed. For a calendar-year org, the first invoice of a yearly level is pro-rated (see below).
- **Approval ("How applications are approved"):** *Applicants join right away* (no review) or *An officer reviews each application* (an owner or admin approves or rejects it on the Applications page).
- **Member limit (optional):** the most members who can hold the level at once (pending payment, active, grace or suspended). Approvals stop when it is full and the list shows a "Full" badge; you cannot lower the limit below the members already on the level. Empty means no limit.
- **Archiving:** levels are never deleted. Archive one (after a confirmation dialog) to hide it from the join page and level pickers; members already on it keep it and can renew. Restore it from its edit page.
- **Level order:** the join page lists active levels in the list's order. Change it with the **Move up / Move down** buttons on each level (labelled "Move Gold up", usable with Tab and Enter); after a move, focus stays on the moved level and a message says its new place ("Gold is now 1 of 3").
- **Accessibility:** checked with axe at 375 px and 1440 px (`e2e/membership-levels-a11y.spec.ts`): list, create and edit form (also with errors) and the archive confirmation have no serious or critical issues.
- **Pro-rated first-year dues (MEM-03-5).** When an application is approved, the member's first invoice depends on the org's membership year (Settings → Membership year):
  - **Calendar year, yearly level:** the membership runs to 31 December, so the first invoice covers only the months left in the year, **counting the join month as a whole month**: dues × (13 − join month) ÷ 12. Joining in July on a ₱1,200.00 level costs ₱600.00 (6 of 12 months); joining in January costs the full ₱1,200.00; joining on 31 December costs ₱100.00 (1 month); joining on 29 February costs ₱1,100.00 (11 months). Renewals from 1 January bill the full dues.
  - **Anniversary year, yearly level:** the first invoice covers one full year from the join date (join date + 1 year − 1 day) at the full yearly dues. Never pro-rated.
  - **Monthly and lifetime levels:** never pro-rated, in either setting.
  - **Rounding:** always to the nearest whole centavo, halves rounded up, in integer maths (`(dues × months + 6) ÷ 12`), so the same inputs always give the same amount. Example: ₱1,500.50 × 11/12 = ₱1,375.4583… → ₱1,375.46.
  - The join date is the approval day (Manila). The join page shows the pro-rated first invoice under each affected level ("…if approved this month" for levels an officer reviews), and the review queue shows "First invoice if approved today" on each waiting application and in the Approve dialog.
  - The rule lives in `firstYearDues()` (`src/lib/domain/first-year-dues.ts`, unit tests for 1 January, 1 July, 31 December and 29 February in both settings) and in the database function `membership.first_year_dues_centavos()`, which the approval uses; keep both in sync.

### Join & applications (MEM-04)

Full details (tables, functions, SQL tests): `docs/modules/MEM-04.md`.

- **Join page** `/o/<slug>/join` (public, no sign-in): the visitor picks one of the org's active levels, enters their name, email and the org's custom fields, and submits. Every field is validated with zod on the server. On a phone it is one column with 44 px controls. A failed submit shows a summary that screen readers announce, puts each error under its field and moves focus to the first one. The confirmation looks the same for every email, so it never reveals whether someone is already a member.
- **Privacy consent**: the whole privacy notice (RA 10173) is shown above the checkbox, and the checkbox says what the applicant agrees to. The application stores the notice version (`PRIVACY_NOTICE_VERSION`; bump it when the notice or checkbox text changes) and the consent time, set by the database.
- **Review queue** `/o/<slug>/applications` (org owners and admins; platform admins read-only; others get 403): tabs for waiting, approved and rejected applications. Approve and Reject each ask for confirmation in a dialog that says what will happen; rejecting needs a note, which is emailed to the applicant. Approving creates the member (next member number), an open first invoice for the level's dues and a queued welcome email, all in one database transaction.
- **Auto-approve levels**: an application for a level with approval set to "Automatic" (shown to visitors as "Instant approval") is approved by the database as soon as it is saved. If that is not possible (level full, email already a member), it waits in the queue with the reason shown to officers.
- **Abuse limits**: 3 applications per email per org per 24 hours, and 30 per org per 10 minutes.
- **Custom fields builder** `/o/<slug>/fields` ("Join form" in the org menu; owners and admins only, others get 403): add, edit, delete and reorder the extra questions the join page asks. Types: text, choice (pick one; needs at least one option, one per line), date and file. Each field can be marked required, and the join page asks the fields in the builder's order. An org has at most 30 fields, 2 of them file fields; a file field keeps its type.
- **Government IDs are not collected**: a label that asks for one is refused with "Government IDs are not collected…", in the builder and by the database. Blocked labels include TIN, SSS number, GSIS, PhilHealth ID, Pag-IBIG/HDMF, UMID, PhilSys/National ID/PhilID, passport no., driver's license/LTO, PRC ID or license, postal ID, voter's ID/COMELEC, senior citizen/OSCA ID, PWD ID, NBI and police clearance, and "government ID"/"valid ID". The check ignores case, extra spaces and punctuation ("t.i.n.", "S S S", "Phil-Health"). A field saved earlier with such a label is never shown on the join page.
- **File answers**: the join page takes JPG, PNG, WebP or PDF files up to 5 MB. The server checks each file's size and its real type (from the first bytes) before saving anything, then stores it in the private `custom-field-files` bucket under `<org_id>/applications/<application_id>/<field_id>.<ext>`. Only the org's owners and admins can open applicant files (from the review queue, through a short-lived link). Treasurers, members, platform admins and other orgs cannot.

### Member records (MEM-05)

Full details (screens, rules, functions, SQL tests, security check): `docs/modules/MEM-05.md`.

- **Members table** `/o/<slug>/members` (owners, admins and treasurers; platform admins read-only; members get 403): member number, name, email, level, status and expiry date, 25 rows per page with "Showing 1–25 of 1,235 members" and **Previous page** / **Next page**. On a phone (375 px) it keeps the member number, the name with the email under it, and the status; level and expiry date return from 640 px, email from 768 px; at 1440 px every column fits.
- **Search and filters**: one search box for name, email or member number (any part, any case), plus **Status** and **Level** filters; **Search** applies them and **Clear** removes them. Everything lives in the URL (`?q=&status=&level=&sort=&dir=&page=`), so a filtered view can be bookmarked or shared. The server checks every value; anything unexpected falls back to the default view.
- **Sorting**: select the **Member no.**, **Name** or **Expiry date** column header (a link, so Tab and Enter work). The sorted column is marked for screen readers (`aria-sort`) and its link says the order and what selecting it does, for example "Name, sorted A to Z. Activate to sort Z to A." Members without a number or expiry date are listed last.
- **Status** is always shown as text in a badge (Active, Grace period, Lapsed, Suspended, ...), never colour alone; Grace period and Lapsed also get one short sentence.
- **Member page** `/o/<slug>/members/<id>`: details and the **status history**, newest first: date and time (Manila), old and new status, the reason, and who made the change ("System (automatic)" for the daily job).
- **Editing** (**Edit member**): owners and admins change name, email, level and batch, and status and dates; treasurers change only status and dates (enforced by the database too). The status list offers only the moves the lifecycle allows, a status change needs a reason (shown in the history), and the expiry date cannot be before the joined date.
- **Import** `/o/<slug>/members/import` (owners and admins): a UTF-8 CSV file (`.csv`) of up to 1,000 members and 1 MB with the columns `full_name`, `email`, `level` (required), `batch`, `status`, `joined_on`, `expires_on` (dates as YYYY-MM-DD); **Download the template** shows the format. Valid rows are imported and every other row is listed in plain words with its spreadsheet row number (the header is row 1), for example "Error: Row 4: The email is missing." or "Duplicate: Row 6: A member of this organization already uses this email." An email already in the organization, or on two rows of the file, is never imported twice.
- **Export**: **Export CSV** (or **Export 12 to CSV** when filtered) downloads exactly the members matching the current search and filters, all pages, in the table's order, with the columns Member no., Name, Email, Level, Status, Batch, Joined, Expires. The file opens correctly in Excel (UTF-8 with BOM), and cells that start with `=`, `+`, `-` or `@` get a leading apostrophe so a spreadsheet never runs them as formulas. An exported file can be imported again.
- **Tests and accessibility** (MEM-05-3, MEM-05-4): SQL tests prove each user reaches only the member rows and history they should; `e2e/member-records-import-export.spec.ts` covers import, report, filter and export; `e2e/member-records-a11y.spec.ts` runs axe (WCAG 2.2 A/AA and best practices) on the members table (also empty, filtered and with no results), member page, edit form (also with an error) and import page (also with a report) at 375 px and 1440 px in light and dark mode, checks that nothing scrolls sideways, and uses search, filters, sorting and paging with the keyboard. It reported no critical or serious issues.

### Dues & payments (MEM-06)

Full details (screens, rules, functions, SQL tests, accessibility checks): `docs/modules/MEM-06.md`.

- **Invoices** `/o/<slug>/invoices` (owners, admins, treasurers; platform admins read-only; others get 403): issue an invoice to a member with the amount in ₱ (filled in from the level's dues), due date and period. Numbers come from the org's counter (`INV-00012`), and a member has at most one unpaid or paid invoice per period start. Below, **Recent invoices** (a table on wide screens, cards on phones) with member, period, due date, amount, status (**Unpaid**, **Paid**, **Waived**, **Cancelled**), "Proof waiting for review" and the receipt link.
- **Proofs** `/invoices` ("Dues & invoices", members): each unpaid invoice with its amount and due date. The member picks GCash or bank transfer, types the reference number and adds a proof: **Choose screenshot or file** (gallery or files) or, on a phone, **Take a photo** with the camera. The file is previewed (thumbnail or PDF name, size, Remove) before **Send proof for INV-…**. JPG, PNG or PDF up to 5 MB, checked by its bytes on the server and stored privately in `payment-proofs`. The invoice then shows **Waiting for review** and stays unpaid until an officer confirms it; a rejected proof shows the reason and the form again.
- **Payments queue** `/o/<slug>/payments` (same officers): every proof waiting for review, oldest first, with the proof image or PDF link (short-lived signed link), member, invoice, amount (flagged when it does not match the invoice), method and reference. **Confirm payment for INV-…** and **Reject payment for INV-…** each ask for confirmation in a dialog that says what will happen; rejecting needs a reason, which is emailed to the member (via the outbox). Confirming marks the invoice paid, activates or extends the membership and issues a receipt, all in one transaction. **Recently reviewed** lists the last 50 with who reviewed them, the reason and the receipt.
- **Receipts**: one per confirmed payment, numbered `OR-00021` from the org's counter. A one-page A4 PDF generated on request (org, member, invoice and period, method and reference, amount in ₱), for the member at `/invoices/receipts/<id>` and for officers at `/o/<slug>/receipts/<id>`. It is an acknowledgement of dues, **not a BIR-registered official receipt**.
- **Waivers**: an unpaid invoice with no proof waiting can be waived by the same officers. **Waive INV-…** opens a confirmation dialog that needs a reason; the invoice shows **Waived** with the reason, and the period counts as covered (the membership is extended like a paid invoice). Paid, cancelled and waived invoices cannot be waived.
- **Money and wording**: amounts are integer centavos in the database and always shown as `₱1,234.50` (2 decimals, right-aligned in tables). Payment statuses read **Waiting for review**, **Confirmed** and **Rejected**.
- **Platform admin** `/admin/payments`: read-only counts of proofs waiting for review and unpaid invoices per organization.
- **Accessibility checks** (MEM-06-4): axe (WCAG 2.2 A/AA and best practices) reported no issues on the invoices, proof upload, payments queue and admin pages, including their dialogs, errors and empty states, at 375 px and 1440 px. The receipt is a PDF (tagged with its title and language `en-PH`).
- **Partial payments** (MEM-06-5): the proof form asks **Amount you paid (₱)**, filled in with the balance; a member may pay less and the rest later, never more than the balance (refused on the form, by the server action and by the database). Each confirmed payment gets its own receipt. A partly paid invoice shows **Amount paid** and **Balance** (member and officer screens) and **stays unpaid**; when the confirmed payments reach the invoice amount it becomes paid and the membership is extended once. The queue flags **Partial payment** or **More than the balance**, and a partly paid invoice cannot be cancelled (waive the balance instead).
- **Payments report** `/o/<slug>/payments/report` (MEM-06-5; same officers and platform admins): choose a period (From / To, default this year) to see **Collected**, **Outstanding** and **Waived** totals in ₱ and one row per invoice whose period starts in it. Paid invoices count as collected, unpaid ones split into collected (confirmed payments) and outstanding, waived ones into collected and waived; cancelled ones do not count. **Download CSV** exports the same rows (one per invoice, amounts in pesos with 2 decimals) and a final Total row with the same totals as the screen. axe reported no issues on the report and the partial-payment invoice views at 375 px and 1440 px.

### Renewals & reminders (MEM-07)

Full details (job, tables, functions, SQL tests, job route): `docs/modules/MEM-07.md`.

- **Daily job**: every day at 00:05 Manila time (pg_cron, or `POST /api/jobs/renewals` with the `RENEWALS_JOB_SECRET` bearer token from any scheduler), for every organization. Running it again the same day changes nothing. Officers can also press **Run today's renewals now** on **Renewals** `/o/<slug>/renewals` (owners, admins and treasurers; platform admins read-only; members get 403).
- **Renewal invoices**: an active member on a yearly or monthly level whose membership ends in the next 30 days gets one unpaid renewal invoice for the next period (next `INV-` number, the level's dues, due on the expiry date). Lifetime levels, suspended and archived members are skipped, and a cancelled or waived renewal is not issued again.
- **Reminders (30, 7 and 0 days)**: while the renewal invoice is unpaid, the member gets one reminder email 30 days before, 7 days before and on the expiry date (queued in the outbox; no real email is sent). If a day was missed, the reminder that was due is still sent once. Each reminder reads like an email: "Your <org> membership ends on 31 Dec 2026", with the invoice number, the amount in ₱ with 2 decimals (`₱1,500.50`) and the due date. Owners and admins see the latest ones under **Reminder emails** on the Renewals page.
- **Grace period**: the day after the expiry date, an unpaid member moves to **Grace period**. They keep their benefits for the organization's grace days (Settings → Membership year and grace period, 0 to 365, default 30).
- **Lapse**: the day after the last grace day, a member who still has not paid becomes **Lapsed**. With 0 grace days they lapse the day after expiry.
- **Reinstatement**: when an officer confirms (or waives) the renewal invoice, a grace member is active again with the new expiry date, and a lapsed member is reinstated. If the renewal period is already over, the membership restarts that day.
- **Plain wording**: Grace and Lapsed always show as text with one short sentence (members list and page, member dashboard, Renewals page), never colour alone. The status history says why in plain words, for example "Grace period started: renewal not paid by the expiry date, 31 Dec 2026", "Grace period ended: renewal not paid within 30 days after the expiry date, 31 Dec 2026" or "Payment confirmed for invoice INV-00012 (reinstated after lapse)".
- **Accessibility checks** (MEM-07-4): `e2e/renewals-a11y.spec.ts` runs axe (WCAG 2.2 A/AA and best practices) at 375 px and 1440 px on the Renewals page (renewal invoices, reminder emails, grace and status history), the members list, a lapsed member's page, the officer and member invoices pages and the member dashboard, and checks that nothing scrolls sideways.
- **Renewals board** (MEM-07-5) `/o/<slug>/renewals/board` (button **Renewals board** on the Renewals page): three lists with their counts, side by side on wide screens and stacked on phones: **Due in the next 30 days** (active members on a level that renews whose membership ends today or in the next 30 days), **In grace period**, and **Lapsed this month** (lapsed in the current Manila calendar month; someone who lapsed last month is not listed). Each member shows member number, name, level, expiry date and the open amount in ₱ (open invoices minus confirmed payments). Owners and admins can press **Send reminder to 12 members in grace** (the button names the list and its count) and confirm: one reminder email per member in that list is queued in the outbox (template `renewal.board_reminder`, no real email is sent), and the screen says how many were queued. Sending again queues another set. Treasurers and platform admins see the board read-only; members get 403. axe reports no critical or serious issues on the board and the confirmation dialog at 375 px and 1440 px (`e2e/renewals-board.spec.ts`).

### Member portal & card (MEM-08)

Full details (screens, rules, functions, tests): `docs/modules/MEM-08.md`.

- **Dashboard** `/` (signed-in members): profile photo or initials, name, email and phone, then one card per linked membership with status, level, "Valid until" date and countdown, and open dues in ₱. Actions: **View open invoices**, **Membership card** (when there is a card), **Edit profile** and **Membership details**. Each action is described by its org's name, so screen readers can tell several memberships apart. Members only ever see their own memberships; any other id shows "Membership not found".
- **Profile** `/profile`: edit display name (required) and phone; upload, replace or remove a profile photo (JPG, PNG or WebP, up to 2 MB, checked by its bytes on the server). Every control has a label and works by keyboard. After saving, focus moves to the "saved" message, or to the first field with an error. Remove photo is a separate form, so pressing Enter in the upload form never removes the photo.
- **Membership card** `/card`: org name, logo and brand colour, member name and number, level, "Valid until" date, LAPSED or SUSPENDED when not in good standing, and a QR code to the verify page. The card is one SVG that fits the screen width (343 px wide on a 375 px phone, with no text under 7 px). Its alt text lists every value and where the QR code leads. Text on the brand colour is white or near-black, whichever has at least 4.5:1 contrast (`readableTextColor`). Pending-payment members see "Your card is on its way" and a link to their invoices instead.
- **PNG download**: **Download PNG** draws the same SVG at 2x (1712 x 1080 px), so the file matches the screen and stays sharp when zoomed on a phone. **Open verify page** opens the card's verify page in a new tab.
- **Verify page** `/o/<slug>/verify/<member no>` (public, `noindex`, opened from the QR code): the org banner, the member's name and level, and their status as text with an icon (**Active** with a check, **Lapsed** with a warning, never colour alone) plus a plain sentence ("This membership is in good standing."). Nothing else about the member is shown. Unknown numbers show "No member found". Lookups are limited per visitor IP.
- **Member directory** (MEM-08-5, opt-in, **off by default**): an org owner or admin turns it on under Organization settings → Member directory. Then:
  - **In the portal** `/memberships/<id>/directory` (members in good standing and officers): search by name and filter by level or batch. A **Member directory** button appears on the dashboard.
  - **Directory settings** `/memberships/<id>/directory/settings` (also linked from Profile): each member opts in or out and ticks which details appear next to their name: level, batch, member number, member since, email, phone, and custom fields the org marked "show in directory" (never file uploads). Labelled checkboxes, usable with Tab and Space. Opting out removes the member on the next page load.
  - **Public** `/o/<slug>/directory` (no sign-in, `noindex`): the same list without email or phone. `/directory` lists the clubs that turned it on; any other club shows "No public directory".
  - Only opted-in members in good standing (active or grace) of that org ever appear. A level or batch filter only matches members who show that value, so filters never reveal hidden details. Lists come from `membership.member_directory()` / `public_directory()`; nothing else can read other members' rows.
- **Accessibility checks** (MEM-08-4, MEM-08-5): axe (WCAG 2.2 A/AA and best practices) reported no issues on the dashboard, profile, card, membership, invoices, verify, directory, directory settings, organization settings and public directory pages at 375 px and 1440 px. axe-core is MPL-2.0, so it is not a project dependency; see the module notes for how it was run.

### Communications (MEM-09)

Full details (screens, merge fields, segments, functions, tests): `docs/modules/MEM-09.md`. Owners and admins manage everything here; platform admins can read the outbox; treasurers and members get 403.

- **Email templates** `/o/<slug>/templates`: create, edit and delete reusable emails (name, subject, plain text). The editor shows a live preview with example values. On a template's page, **Queue email** sends it to one member (into the outbox).
- **Merge fields**: `{{name}}` (member's name), `{{level}}` (membership level), `{{expiry}}` (expiry date, "31 Dec 2026"), `{{amount}}` (amount due: the latest open invoice, else the level's dues, as "₱1,500.00") and `{{org}}` (organization name). Insert them with the **Insert a merge field** buttons (at the cursor) or type them. Unknown fields such as `{{tin}}` are refused when saving. A missing value becomes "—". Everything is plain text: HTML or script typed into a template, an announcement or a name shows as those characters and never runs.
- **Outbox** `/o/<slug>/outbox`: every email the app "sends" (templates, announcements, reminders, invitations), with recipient, subject, template, status and queued time (Asia/Manila, "15 Dec 2026, 9:00 AM"). Filter by recipient or status; open one to read it as the recipient would. **These emails are simulated and never sent** to a real inbox. Platform admins see counts per organization at `/admin/outbox`.
- **Announcements** `/o/<slug>/announcements`: write a subject and text (merge fields allowed), choose the **segment**, save it as a draft or send it. Sending asks for confirmation ("Send to 3 members") and queues one personalised email per member in the outbox. The same announcement is never sent twice, so double-clicking never doubles the emails.
- **Segments**: any mix of levels, statuses and batch (all optional). With no status ticked, everyone except rejected and archived members is included. The form shows **Recipients: N members** before sending; Send is off when nobody matches.
- **Sent log**: the Announcements page lists drafts and sent announcements with the send time (Asia/Manila), subject, segment and number of recipients. Members read the announcements they received, newest first, under **Announcements** `/announcements` in the portal; they never see drafts or announcements sent to other segments.
- **Accessibility checks** (MEM-09-4): `e2e/communications-polish.spec.ts` runs axe (WCAG 2.2 A/AA and best practices) at 375 px and 1440 px, light and dark, on the templates list, template editor, outbox list and email preview, announcement editor and sent log, and checks that the outbox and preview do not scroll sideways at 375 px.

### Reports & dashboard (MEM-10)

Full details (rules, functions, tests): `docs/modules/MEM-10.md`.

- **Org dashboard** `/o/<slug>/dashboard`: owners, admins and treasurers see the reports below; platform admins see the same numbers read-only. Members see only the plain org page (member and level counts, no reports), and the report functions answer them with HTTP 403. Every number covers one org only. Dates use Manila time.
- **KPIs** (one card each, with a short note on how it is counted; stacked on phones, one row on wide screens):
  - **Renewals due in 30 days**: active members whose membership ends today or in the next 29 days.
  - **Dues collected this month** and **this year**: payments confirmed in the Manila calendar month or year, in ₱ with 2 decimals. Proofs waiting for review and rejected proofs are not counted.
  - **Members by status**: one count per status (Applied, Pending payment, Active, Grace period, Lapsed, …). Each member is counted once, and the counts match the members table filtered by status.
- **New vs lapsed members chart**: bars for each of the last 12 Manila months. **New** = members whose first payment was confirmed that month. **Lapsed** = members whose grace period ended that month without payment. New bars are solid on the left and lapsed bars striped on the right, so the chart does not depend on colour. A one-sentence summary is read out to screen readers, and **Show the numbers as a table** lists every month. When data is thin, a short note explains it (for example "No one joined in these 12 months").
- **Retention rate** = members who renewed ÷ members due to renew, over the 12 months before the report date.
  - **Due to renew**: members whose membership period ended in that window. Lifetime members never renew.
  - **Renewed**: the next period was paid or waived, whether early, on time, in grace or after lapsing. Members still in their grace period count as not renewed yet.
  - The screen shows the formula, the dates and the counts ("4 of 9 members due to renew did renew"). With few members, it notes how much one renewal moves the rate. Only exactly all or none shows 100% or 0%.
- **Dues ageing**: unpaid invoices past their due date, grouped **0–30**, **31–60** and **over 60** days overdue. Each group shows its ₱ total and number of invoices, followed by the overall total. Paid, waived and cancelled invoices, and invoices due today or later, are not overdue.
- **Report date**: the **Report date** field (`?asOf=YYYY-MM-DD`) shows the chart, retention and ageing as they were on an earlier day. An invalid or future date shows a plain error, and the reports stay on today. Each report loads on its own, with its own loading, empty and error states, and errors never show database details.
- **Demo data**: the fake seed has no member who joined in the last 12 months and no paid renewals. So on the seed orgs the chart shows only the seed lapses, and retention reads 0% (0 of 6), with notes explaining why.
- **Tests and accessibility** (MEM-10-3, MEM-10-4):
  - SQL tests `dashboard_kpis`, `dashboard_reports` and `dashboard_reports_security` check the exact figures, org isolation and that platform admins are read-only.
  - `e2e/dashboard-reports-flow.spec.ts` confirms a ₱500.00 payment and checks that dues collected this month rise by ₱500.00.
  - `e2e/dashboard-reports-a11y.spec.ts` runs axe (WCAG 2.2 A/AA and best practices) on the dashboard, in its empty, populated, table-open and invalid-date states, at 375 px and 1440 px in light and dark mode. It reported no critical or serious issues.

## UI consistency (MEM-UI)

Every screen follows the patterns in [`UI.md`](UI.md): the shared page layout (`PageHeader` with title, description, primary action and breadcrumbs), one table, form, message, empty, loading and error pattern each, theme tokens only (checked by `npm run lint`) and a light/dark/device theme switch in the header. `e2e/ui-consistency.spec.ts` runs axe on every page at 375 px and 1440 px in both themes.

| Page | Before | After | After, dark mode |
| --- | --- | --- | --- |
| Members (officer) | ![Members page before](docs/screenshots/mem-ui/members-before.png) | ![Members page after](docs/screenshots/mem-ui/members-after.png) | ![Members page after, dark mode](docs/screenshots/mem-ui/members-after-dark.png) |
| Membership levels (officer) | ![Levels page before](docs/screenshots/mem-ui/levels-before.png) | ![Levels page after](docs/screenshots/mem-ui/levels-after.png) | ![Levels page after, dark mode](docs/screenshots/mem-ui/levels-after-dark.png) |
| Dues & invoices (member) | ![Invoices page before](docs/screenshots/mem-ui/invoices-before.png) | ![Invoices page after](docs/screenshots/mem-ui/invoices-after.png) | ![Invoices page after, dark mode](docs/screenshots/mem-ui/invoices-after-dark.png) |

Screenshots use the fake seed data at 1440 px. Before MEM-UI there was no dark mode.

## SQL tests (local Postgres only)

Run the SQL/RLS tests on a throwaway local Postgres 16 (never on a Supabase project):

```bash
PGHOST=localhost PGUSER=postgres bash supabase/tests/run.sh    # every test file
bash supabase/tests/run.sh org_onboarding                      # one file
```

For each `supabase/tests/*.test.sql` file it creates a fresh database, applies `supabase/tests/00_local_supabase_stub.sql` (minimal `auth`/`storage` stand-ins), every migration in file-name order and `supabase/seed.sql`, then runs the file. Every check prints `PASS`; the first `FAIL` or `ERROR` stops the run.

Each test file's header comment says what it checks, and its module's notes in `docs/modules/` list it. `foundation_fixes.test.sql` checks the RLS rules above (outbox, audit log, invoice uniqueness, storage across two orgs).

## End-to-end tests (Playwright)

`e2e/` holds browser tests of the main flows against the **local** stack only: run `npm run db:start`, set up `.env.local` (above), then `npm run test:e2e` (it starts `npm run dev` if it is not already running). Tests sign in with a fresh `@example.com` user through `/login` and read the code from the local Mailpit. If Playwright's own browser is not installed, run `npx playwright install chromium` once, or point `E2E_CHROMIUM_PATH` at a Chromium binary. Never run them against a shared or production project.

### Journey tests (MEM-E2E)

Each journey in [JOURNEYS.md](JOURNEYS.md) has its own spec, named as in that file (`e2e/org-setup-and-levels.spec.ts`, `join-and-approve`, `gcash-payment-receipt`, `renewal-grace-lapse`, `member-card-verify`, `officer-dashboard-reports`), with one test per journey step, run in order. To run them locally:

```bash
npm run db:start       # or npm run db:reset for a fresh seed
npm run test:journeys  # all six journeys, one at a time (starts npm run dev if needed)
npx playwright test e2e/join-and-approve.spec.ts   # one journey
```

- `.env.local` needs every variable in the table above, including `RENEWALS_JOB_SECRET` and `SUPABASE_SERVICE_ROLE_KEY` (the renewal journey calls the job route with fake dates and seeds one expiry date in the past) and `ALLOWED_EMAIL_DOMAIN` including `example.com`.
- Every journey creates its own org and `@example.com` people per run, so the journeys can run in any order and again on the same database. They run the renewal job only for past days, so they do not change what other journeys created.
- A step that needs a module stage or Stretch feature that is not merged is `test.skip` with the stage key in the reason (for example MEM-10-5). A step that fails because of an open bug is `test.fail` with a link to the bug issue; remove that line when the bug is fixed.
- CI runs them in the `journeys (e2e)` job of `.github/workflows/ci.yml` on a fresh local Supabase with the seed data.

## Sign-in & roles

Details, screens and tests per stage: `docs/modules/MEM-02.md`.

- **Email code.** `/login` → enter an email → "Email me a sign-in code" → Supabase emails a 6-digit code → enter it on the "Check your email" step. Only `ALLOWED_EMAIL_DOMAIN` addresses get a code, and "code sent" / "wrong code" look the same whether or not the email already has an account. The code field accepts paste (spaces and dashes are ignored, also by the server), opens the number keyboard on phones and offers one-time-code autofill. "Send a new code" stays on the code step. In the shared project, set the Supabase "Magic Link" email template to show `{{ .Token }}` (locally `supabase/templates/magic_link.html` already does); locally the email lands in Mailpit.
- **Google.** "Continue with Google" (server action with the `hd=<ALLOWED_EMAIL_DOMAIN>` hint). `/auth/callback` exchanges the code, then **checks the email domain server-side**; other domains are signed out and sent to `/login?error=domain`. The callback only redirects to paths on this site (`safeNextPath()`).
- **Roles.** Platform level: `membership.user_roles` (`admin` = ThinkBIT platform admin, read-only across orgs; everyone else is `member`). Org level: `membership.org_roles` per organization (`owner`, `admin`, `treasurer`). `src/proxy.ts` refreshes the session on every request, redirects signed-out users to `/login` and returns 403 for `/admin/*` unless platform admin; server code checks again with `getCurrentUser()`, `requireUser()`, `requireRole("admin")` (`src/lib/auth/session.ts`) and `getOrganizationBySlug()` (`src/lib/orgs.ts`). Officer pages answer HTTP 403 to everyone else.
- **Officer 2FA.** Anyone with an `org_roles` row must pass authenticator-app (TOTP) 2FA before any officer page: no app yet → `/mfa/setup` (QR code with the setup key as text beside it, then the first code); enrolled but not verified in this session → `/mfa/verify`. Members are never asked. In the shared project turn on Authentication → Multi-Factor → Authenticator app (TOTP); locally `supabase/config.jsonc` does.
- **Account claim.** After every sign-in (email code and Google) `claim_my_memberships()` links member rows an officer created with the same **confirmed** email to the account, at most one per org. The dashboard lists them under "Your memberships".
- **Sign-out.** User menu → "Sign out" ends this browser's session; "Sign out on all devices" ends every session of the user (`signOut({ scope: "global" })`), and other browsers are signed out on their next page load.
- **Audit log** (`/o/[slug]/audit`, owner only; admins, treasurers, members and platform admins get the 403 page). Creating, editing or deleting a level, member, invoice, payment or officer role writes exactly one `audit_log` row through database triggers (`membership.audit_row_change()`): actor (`auth.uid()`, "System" for jobs), action `<entity>.create|update|delete`, and before/after values (edits store only the changed columns). App code must not also call `log_audit()` for those tables; other officer actions (settings, applications, renewals, level reorder) still use `log_audit()`. The viewer lists entries newest first (50 per page, "Older entries") with when (Manila time), who, what, the record and the before and after values; its table scrolls inside its own box on phones. Rows are append-only for everyone, including the service role and the table owner (only deleting the whole organization or user removes or anonymizes them). Only owners (and platform admins, through `list_audit_log()`) can read the log. Details: `docs/modules/MEM-02.md`.
- **Messages.** Every sign-in and 2FA error says what to do next (texts in `src/lib/auth/sign-in-messages.ts` and `src/app/mfa/actions.ts`); the `error` query parameter only picks a known message.
- Public routes (no sign-in): `/apply`, `/directory`, `/verify/*`, `/o/[slug]` and `/o/[slug]/join`.
- Also reachable without sign-in: `/api/jobs/*` for schedulers; each job route checks its own secret and answers 401 without it (MEM-07-3).
- Also public: the member verify page `/o/[slug]/verify/[memberNo]` (QR code on the membership card; name, level and Active/Lapsed only).

Note: Supabase still creates an `auth.users` row for a rejected domain before the callback signs it out. Such users can't use the app. To block them at sign-up too, set the Google consent screen to Internal (above) or add a Supabase "Before User Created" auth hook.

## Deploying (Netlify)

Netlify project `thinkbit-membership` (https://thinkbit-membership.netlify.app), production branch `release`. Every PR gets a free Deploy Preview; the organizer merges `main` into `release` to update the live site (the free plan allows about 20 production deploys a month). `netlify.toml` sets the build. Set the four env variables above in Project configuration → Environment variables. CI builds with placeholder values, so real keys exist only in Netlify.

Renewal job route (MEM-07-3, optional): to run the daily renewal job from an external scheduler instead of pg_cron, also set `RENEWALS_JOB_SECRET` and `SUPABASE_SERVICE_ROLE_KEY` and POST to `/api/jobs/renewals` with `Authorization: Bearer <secret>` (`docs/modules/MEM-07.md`).
