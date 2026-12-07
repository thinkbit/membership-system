# Membership System

Multi-tenant membership platform for Philippine clubs and alumni groups: applications, membership levels, dues, renewals, payments and a member directory. Every organization's data is isolated by `org_id` + RLS. See [SCOPE.md](SCOPE.md) for the product scope and [CLAUDE.md](CLAUDE.md) for code conventions.

Stack: Next.js 16 (App Router) · TypeScript · Tailwind v4 · shadcn/ui · Supabase (schema `membership`) · Vitest · Vercel.

## Local setup (about 10 minutes)

Requirements: Node 22 (`nvm use`), npm, access to the team Supabase project.

```bash
npm ci
cp .env.example .env.local   # then fill in the values (see below)
npm run dev                  # http://localhost:3000
```

`.env.local`:

| Variable | Where to find it |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase → Project Settings → API → Project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase → Project Settings → API → `anon` public key |
| `ALLOWED_EMAIL_DOMAIN` | Your company Google Workspace domain, e.g. `example.com` |
| `NEXT_PUBLIC_SITE_URL` | `http://localhost:3000` locally; the Vercel URL in production |

Never commit `.env.local` or paste keys into chat, issues or code. Ask the organizer for access instead.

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
   - Site URL: the production URL (e.g. `https://membership-system.vercel.app`)
   - Additional Redirect URLs: `http://localhost:3000/auth/callback`, `https://<prod-domain>/auth/callback`, and for Vercel previews `https://*-<vercel-team>.vercel.app/**`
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

Multi-tenant: every org's data is isolated by `org_id` + RLS. All tables are in schema `membership`; migrations: `20261207000000_init_membership_schema.sql` (platform `user_roles`) and `20261207010000_data_foundation.sql` (everything below). Types: `src/lib/supabase/types.ts`. Money is integer **centavos**.

| Table | Purpose |
|---|---|
| `organizations` | Tenant (club / alumni group): `slug`, `name`, `logo_path`, `primary_color`, `settings` jsonb (`membership_year` calendar/anniversary, `grace_days`, `directory_enabled`, `plan`) |
| `profiles` | One per auth user (`id = auth.users.id`), auto-created on sign-up. Not org-scoped |
| `org_roles` | Org officers: `owner`, `admin`, `treasurer` (unique per org + profile) |
| `membership_levels` | Levels/tiers: dues (centavos), period year/month/lifetime, approval auto/review, `max_members` |
| `members` | Membership in an org: `member_no`, level, status, `joined_on`/`expires_on`, directory opt-in, `batch`, `custom` jsonb, `profile_id` (null until claimed) |
| `member_status_history` | Every status change (written by trigger; read-only) |
| `applications` | Public apply form submissions (anon may insert), review status/notes |
| `custom_fields` | Per-org extra fields (text/choice/date/file); values in `members.custom` keyed by field id |
| `invoices` | Dues invoices: `invoice_no`, amount, period, status open/paid/waived/void |
| `payments` | GCash/bank/cash payments with proof; pending → confirmed/rejected by treasurer or admin |
| `receipts` | One per confirmed payment (`receipt_no`, PDF path) |
| `announcements` | Messages to member segments (scheduled/sent) |
| `outbox` | Simulated email queue. **Nothing ever sends real email** |
| `audit_log` | Append-only actor/action/before/after log |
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

Access (RLS): officers manage their own org (owner: everything; admin: everything except owner roles, finance included; treasurer: invoices/payments/receipts plus member status/dates). Members read their own member row, invoices, payments, receipts and sent announcements, and may submit pending payments for their own open invoices. Anonymous visitors only read `public_organizations`, active levels and custom field definitions, and insert applications. Platform admins can read everything.

## How auth works

- `/login` → "Continue with Google" (server action, `hd=<ALLOWED_EMAIL_DOMAIN>` hint).
- `/auth/callback` exchanges the code, then **checks the email domain server-side**; other domains are signed out and sent to `/login?error=domain`.
- `src/proxy.ts` refreshes the session on every request, redirects signed-out users to `/login`, and returns a 403 page for `/admin/*` unless `membership.user_roles.role = 'admin'`.
- Public routes (no sign-in): `/apply`, `/directory`, `/verify/*`.
- Server helpers: `getCurrentUser()`, `requireUser()`, `requireRole("admin")` in `src/lib/auth/session.ts`.

Note: Supabase still creates an `auth.users` row for a rejected domain before the callback signs it out. Such users can't use the app. To block them at sign-up too, set the Google consent screen to Internal (above) or add a Supabase "Before User Created" auth hook.

## Deploying (Vercel)

Import the repo, set the four env variables above in Project Settings → Environment Variables (Production and Preview), and deploy. CI builds with placeholder values, so real keys exist only in Vercel.
