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

6. **Seed data (local only):** `npx supabase db reset` applies the migrations and `supabase/seed.sql` (2 fake orgs, ~60 fake members, invoices, payments). Never run the seed against production.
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

Multi-tenant: every org's data is isolated by `org_id` + RLS. All tables are in schema `membership`; migrations: `20261207000000_init_membership_schema.sql` (platform `user_roles`), `20261207010000_data_foundation.sql` (everything below) `20261207020000_foundation_fixes.sql` (outbox/audit log hardening, invoice uniqueness, Storage buckets and policies), `20261209000000_membership_levels_complete.sql` (level member limit, archive-only levels, level order) and `20261209054500_org_invites.sql` (officer invitations). Types: `src/lib/supabase/types.ts`. Money is integer **centavos**.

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
| `org_invites` | Officer invitations (`email`, `role`, `accepted_at`). One pending invite per org + email. Written only by `invite_officer()` / `claim_my_invitations()`; owners and admins of the org read them |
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
| `create_organization(org_slug, org_name)` | New org owned by the caller |
| `claim_my_memberships()` | Links member rows whose email matches the caller's confirmed email |
| `invite_officer(org, invitee_email, invitee_role)` | Owner/admin invites an officer (`admin`/`treasurer`; only an owner may invite an owner). Stores the invite and queues exactly one `outbox` row (template `officer_invite`) in one transaction. Errors: `42501` not allowed, `22023` bad email/role, `MI001` already an officer |
| `claim_my_invitations()` | Turns the caller's pending invitations (matched on their confirmed email) into `org_roles` rows. Called by `getMyOrganizations()` on every signed-in page load, so signing in with the invited email is enough |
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
| `payment-proofs` | no | 5 MB, jpg/png/webp/pdf | `<org_id>/<member_id>/<file>` | the member, officers of that org | the member (insert only; no overwrite/delete, upload a new file) |
| `custom-field-files` | no | 5 MB, jpg/png/webp/pdf | `<org_id>/<member_id>/<file>` | the member, officers of that org | the member (insert only) |

"The member" means the caller's claimed member row (`members.profile_id = auth.uid()`) **in that org** (`is_my_member_in_org`). Officers are owner/admin/treasurer; platform admins can read private buckets but never write. Use unique file names (e.g. a uuid) so uploads never need to overwrite. Files from the public apply form (no member row yet) are uploaded by server code with the service role. `organizations.logo_path`, `profiles.photo_path` and `payments.proof_path` hold these object paths.

### Membership levels (MEM-03)

- `/o/[slug]/levels` lists the org's levels; owners and admins create, edit, reorder (up/down) and archive them. Validation lives in `src/lib/domain/membership-level.ts`; data access in `src/lib/levels.ts`.
- **Member limit:** trigger `members_check_level_capacity` refuses to give a seat (`pending_payment`, `active`, `grace`, `suspended`) on a level whose `max_members` seats are all taken, raising SQLSTATE `ML001` with a message naming the limit (`The level "X" is full: it allows at most 2 members.`). `applied` members do not hold a seat yet, so the refusal happens at approval. Detect it with `isLevelFullError()`.
- **Archive, never delete:** `active = false` hides a level from the join page and level pickers (use `getSelectableLevels()`); members already on it keep it and can still renew. Putting a new member on an archived level raises `ML002` (`isLevelArchivedError()`). There is no delete policy.

### Organizations in the app (MEM-01)

- **Setup wizard (4 steps).** Step 1 is `/o/new` (name + URL name, validated with `src/lib/domain/organization.ts`, then `create_organization()` makes the caller the owner; a taken slug returns a field error and creates nothing). Steps 2 to 4 are `/o/[slug]/setup?step=2|3|4`: branding (logo + brand colour), membership year (`calendar`/`anniversary`) and grace days (0 to 365), and officer invites. Every step can be skipped and is editable later in Settings. Finishing lands on `/o/[slug]/dashboard`.
- **Settings** `/o/[slug]/settings` (owners and admins only; a treasurer or member is sent to `/forbidden`): name, logo, brand colour, membership year, grace days, current officers and invitations. Server actions (`src/app/(app)/o/[slug]/actions.ts`) re-check the role and validate with `src/lib/domain/organization-settings.ts`; RLS is the backstop. A colour must be `#RRGGBB` (empty clears it). Logos go to bucket `org-logos` at `<org_id>/<uuid>.<ext>` (2 MB, jpg/png/webp, checked by file signature); the old logo is deleted after the new one is saved. Changes are written to the audit log (`organization.*`).
- **Org header.** `src/app/(app)/o/[slug]/layout.tsx` shows the logo, name and brand colour (`OrgBanner`) above every org page, plus the org's own links.
- **Officer invites.** The invite form calls `invite_officer()`: one `officer_invite` outbox row (status `queued`, payload has role, org name and slug) per invitation; no email is sent. Only company addresses (`ALLOWED_EMAIL_DOMAIN`) can sign in, so other domains are rejected in the form. The invitee signs in with that email and `claim_my_invitations()` grants the role, so the org appears in their switcher.
- **Public landing page** `/o/[slug]` (no sign-in, listed in `src/lib/routes.ts`): org name, logo, brand colour and a join link to `/apply/[slug]`, read through the `public_organizations` view. No members, officers or finance data. Signed-in members and officers of that org see an "Open dashboard" button (so owners can preview their page). A malformed or unknown slug is a 404; deeper paths (`/o/[slug]/...`) and `/o/new` still require sign-in.
- `src/lib/orgs.ts` loads orgs through RLS; a malformed slug, a missing org and an org you do not belong to all render the same 404. The header org switcher lists the orgs you belong to (officer or claimed member).
- Loading and error states: `loading.tsx` / `error.tsx` for `/o/new`, `/o/[slug]/...` and the public landing page; empty states for "no pending invitations".

### SQL tests (local Postgres only)

Run the SQL/RLS tests on a throwaway local Postgres 16 (never on a Supabase project):

```bash
PGHOST=localhost PGUSER=postgres bash supabase/tests/run.sh    # every test file
bash supabase/tests/run.sh org_onboarding                      # one file
```

For each `supabase/tests/*.test.sql` file it creates a fresh database, applies `supabase/tests/00_local_supabase_stub.sql` (minimal `auth`/`storage` stand-ins), every migration in file-name order and `supabase/seed.sql`, then runs the file. Every check prints `PASS`; the first `FAIL` or `ERROR` stops the run.

What each file checks. A new test is a new file plus one line here; no other changes are needed:

- `foundation_fixes.test.sql`: the RLS rules above (outbox, audit log, invoice uniqueness, storage across two orgs).
- `org_onboarding.test.sql`: org creation, slug rejection and isolation between orgs.
- `membership_levels.test.sql`: who may read and write membership levels (owner/admin write; treasurer and member read only; anon sees active levels only).
- `membership_levels_complete.test.sql`: the member limit, archiving, level order and the DB field rules.
- `org_invites.test.sql`: officer invites (one queued outbox row, who may invite, claiming with the invited email, org isolation) and the settings/branding update rules.

## How auth works

- `/login` → "Email me a sign-in code" (6-digit code; only `ALLOWED_EMAIL_DOMAIN` addresses get one) or "Continue with Google" (server action, `hd=<ALLOWED_EMAIL_DOMAIN>` hint).
- For email codes in the shared project, set the Supabase "Magic Link" email template to show `{{ .Token }}` (locally `supabase/templates/magic_link.html` already does).
- `/auth/callback` exchanges the code, then **checks the email domain server-side**; other domains are signed out and sent to `/login?error=domain`.
- `src/proxy.ts` refreshes the session on every request, redirects signed-out users to `/login`, and returns a 403 page for `/admin/*` unless `membership.user_roles.role = 'admin'`.
- Public routes (no sign-in): `/apply`, `/directory`, `/verify/*` and the org landing page `/o/[slug]`.
- Server helpers: `getCurrentUser()`, `requireUser()`, `requireRole("admin")` in `src/lib/auth/session.ts`.

Note: Supabase still creates an `auth.users` row for a rejected domain before the callback signs it out. Such users can't use the app. To block them at sign-up too, set the Google consent screen to Internal (above) or add a Supabase "Before User Created" auth hook.

## Deploying (Netlify)

Netlify project `thinkbit-membership` (https://thinkbit-membership.netlify.app), production branch `release`. Every PR gets a free Deploy Preview; the organizer merges `main` into `release` to update the live site (the free plan allows about 20 production deploys a month). `netlify.toml` sets the build. Set the four env variables above in Project configuration → Environment variables. CI builds with placeholder values, so real keys exist only in Netlify.
