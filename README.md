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

Multi-tenant: every org's data is isolated by `org_id` + RLS. All tables are in schema `membership`; migrations: `20261207000000_init_membership_schema.sql` (platform `user_roles`), `20261207010000_data_foundation.sql` (everything below) `20261207020000_foundation_fixes.sql` (outbox/audit log hardening, invoice uniqueness, Storage buckets and policies) and `20261209000000_membership_levels_complete.sql` (level member limit, archive-only levels, level order). Types: `src/lib/supabase/types.ts`. Money is integer **centavos**.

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
| `create_organization(org_slug, org_name)` | New org owned by the caller |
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
| `payment-proofs` | no | 5 MB, jpg/png/webp/pdf | `<org_id>/<member_id>/<file>` | the member, officers of that org | the member (insert only; no overwrite/delete, upload a new file) |
| `custom-field-files` | no | 5 MB, jpg/png/webp/pdf | `<org_id>/<member_id>/<file>` | the member, officers of that org | the member (insert only) |

"The member" means the caller's claimed member row (`members.profile_id = auth.uid()`) **in that org** (`is_my_member_in_org`). Officers are owner/admin/treasurer; platform admins can read private buckets but never write. Use unique file names (e.g. a uuid) so uploads never need to overwrite. Files from the public apply form (no member row yet) are uploaded by server code with the service role. `organizations.logo_path`, `profiles.photo_path` and `payments.proof_path` hold these object paths.

### Membership levels (MEM-03)

- `/o/[slug]/levels` lists the org's levels; owners and admins create, edit, reorder (up/down) and archive them. Validation lives in `src/lib/domain/membership-level.ts`; data access in `src/lib/levels.ts`.
- **Member limit:** trigger `members_check_level_capacity` refuses to give a seat (`pending_payment`, `active`, `grace`, `suspended`) on a level whose `max_members` seats are all taken, raising SQLSTATE `ML001` with a message naming the limit (`The level "X" is full: it allows at most 2 members.`). `applied` members do not hold a seat yet, so the refusal happens at approval. Detect it with `isLevelFullError()`.
- **Archive, never delete:** `active = false` hides a level from the join page and level pickers (use `getSelectableLevels()`); members already on it keep it and can still renew. Putting a new member on an archived level raises `ML002` (`isLevelArchivedError()`). There is no delete policy.

### Organizations in the app (MEM-01)

- `/o/new` creates an org (name + URL name). The server validates with `src/lib/domain/organization.ts` (slug: 3-63 chars, lowercase letters, numbers, single hyphens, not a reserved word) and calls `create_organization()`, which makes the caller the owner. A taken slug returns a field error and creates nothing.
- `/o/[slug]` is the org's space. `src/lib/orgs.ts` loads the org through RLS; a malformed slug, a missing org and an org you do not belong to all render the same 404.
- The header org switcher lists the orgs you belong to (officer or claimed member).

### Sign-in & roles: officer 2FA, account claim, sign-out everywhere (MEM-02-2)

- **Officer 2FA (authenticator app).** Anyone with an `org_roles` row (owner, admin, treasurer) must pass TOTP 2FA before any officer page. `getOrganizationBySlug()` in `src/lib/orgs.ts` calls `requireOfficerMfa()` (`src/lib/auth/mfa.ts`) whenever the caller's access to the org is an officer role, so every `/o/[slug]/*` page, layout and server action is covered. No authenticator yet → `/mfa/setup` (QR code + setup key, then the first code); enrolled but this session has not passed 2FA (`aal1`) → `/mfa/verify`. A wrong code keeps the session at `aal1`. Members without an officer role are never sent there (`/mfa/*` redirects them back). The rules are pure functions in `src/lib/auth/mfa-rules.ts`. Locally, `supabase/config.jsonc` enables TOTP; in the shared project turn on Authentication → Multi-Factor → Authenticator app (TOTP).
- **Account claim.** Right after every sign-in (email code and Google callback) the server calls `claim_my_memberships()` (`src/lib/auth/claim.ts`): a member an officer imported as `juan@example.com` is linked to the account that signs in with that **confirmed** email, at most one row per org. The dashboard's "Your memberships" section lists the linked memberships.
- **Sign out on all devices** (user menu) calls `signOut({ scope: "global" })`, which ends every session of the user. Other browsers are signed out on their next page load, because `requireUser()` validates the session with the Auth server (`getUser()`), not only the cookie. Plain "Sign out" now ends only the current browser's session.
- Platform admins (`user_roles`) are not org officers and are not asked for 2FA by this stage.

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
- `account_claim.test.sql`: `claim_my_memberships()` links only unclaimed rows matching the confirmed email, never a second row in the same org.

## How auth works

- `/login` → "Email me a sign-in code" (6-digit code; only `ALLOWED_EMAIL_DOMAIN` addresses get one) or "Continue with Google" (server action, `hd=<ALLOWED_EMAIL_DOMAIN>` hint).
- For email codes in the shared project, set the Supabase "Magic Link" email template to show `{{ .Token }}` (locally `supabase/templates/magic_link.html` already does).
- `/auth/callback` exchanges the code, then **checks the email domain server-side**; other domains are signed out and sent to `/login?error=domain`.
- `src/proxy.ts` refreshes the session on every request, redirects signed-out users to `/login`, and returns a 403 page for `/admin/*` unless `membership.user_roles.role = 'admin'`.
- Public routes (no sign-in): `/apply`, `/directory`, `/verify/*`.
- Server helpers: `getCurrentUser()`, `requireUser()`, `requireRole("admin")` in `src/lib/auth/session.ts`.

Note: Supabase still creates an `auth.users` row for a rejected domain before the callback signs it out. Such users can't use the app. To block them at sign-up too, set the Google consent screen to Internal (above) or add a Supabase "Before User Created" auth hook.

## Deploying (Netlify)

Netlify project `thinkbit-membership` (https://thinkbit-membership.netlify.app), production branch `release`. Every PR gets a free Deploy Preview; the organizer merges `main` into `release` to update the live site (the free plan allows about 20 production deploys a month). `netlify.toml` sets the build. Set the four env variables above in Project configuration → Environment variables. CI builds with placeholder values, so real keys exist only in Netlify.
