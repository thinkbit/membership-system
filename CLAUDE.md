# CLAUDE.md: Membership System

Conventions for Claude Code (and humans) working in this repo. Read `SCOPE.md` and your GitHub issue first.

@AGENTS.md

## Stack
- Next.js 16 (App Router, `src/` dir) + React 19 + TypeScript strict
- Tailwind CSS v4 + shadcn/ui (new-york style, Radix primitives, lucide icons)
- Supabase (Postgres + Auth with email code and Google + Storage) via `@supabase/ssr`
- Vitest for unit tests, ESLint (eslint-config-next), Node 22, npm (commit `package-lock.json`)
- zod is installed: validate every form/action input on the server with it

## Folder structure
```
src/
  app/
    (app)/            signed-in area, wrapped in the app shell (header + sidebar)
      admin/          admin-only pages (proxy + admin/layout.tsx both enforce role)
    (public)/         no sign-in: /apply, /directory, /verify/[memberNo]
    auth/             sign-in server actions (email code, Google, sign-out) + /auth/callback
    login/ forbidden/ login page and 403 page
  components/
    ui/               shadcn/ui components (generated style, edit sparingly)
    app-shell/        header, sidebar nav, mobile sheet, user menu
    empty-state.tsx   use for empty lists / no results
    placeholder-page.tsx  "Coming in MEM-xx" body; replace it when you build the page
  config/
    app.ts            app name + DB schema name
    navigation.ts     sidebar items per role, each mapped to its backlog task key
  lib/
    supabase/         client.ts (browser), server.ts (RSC/actions/routes), middleware.ts (proxy), types.ts
    auth/             session.ts (getCurrentUser/requireUser/requireRole), roles.ts, email-domain.ts
    env.ts            typed env access
    routes.ts         public/admin route lists used by the proxy
    domain/           pure business rules + tests: member-status.ts (lifecycle), money.ts (centavos <-> ₱)
  proxy.ts            Next 16 name for middleware.ts: session refresh + route protection
supabase/migrations/  SQL migrations (timestamped, never edit a merged one; add a new file)
supabase/seed.sql     fake demo data for `supabase db reset` (local only)
supabase/tests/       SQL RLS checks for a local throwaway Postgres (see README "SQL tests")
```

## Supabase
- Import clients only from `@/lib/supabase/{client,server}`. Never call `createClient` from `@supabase/supabase-js` directly in app code.
- All tables live in schema `membership`; the clients default to it, so `supabase.from("members")` targets `membership.members`.
- **Multi-tenant.** Every org-scoped table has `org_id uuid not null references membership.organizations (id) on delete cascade`, an index starting with `org_id`, `alter table ... enable row level security;` and explicit policies. No exceptions.
- Write policies with the helpers, never ad-hoc joins on `org_roles`: `membership.has_org_role(org_id, array['owner','admin'])` (managers), `array['owner','admin','treasurer']` (finance), `array['owner','admin','treasurer']` (all officers), `membership.is_org_member(org_id)`, `membership.is_my_member(member_id)`, `membership.is_my_invoice(invoice_id)`. Add `or (select membership.is_admin())` to SELECT policies (platform admin is read-only).
- References to another org-scoped row use a composite FK `(org_id, x_id) references t (org_id, id)` so rows can never point at another org.
- New SECURITY DEFINER functions: `set search_path = ''`, schema-qualify every name, revoke from `public`/`anon` unless anon truly needs it.
- Never grant `anon` access to member, finance or log tables. Public pages read through a narrow view or function (see `public_organizations`).
- After changing SQL, add checks in a new `supabase/tests/<topic>.test.sql` file and run `bash supabase/tests/run.sh` on a local Postgres (README "SQL tests"), and update `src/lib/supabase/types.ts` in the same PR (currently hand-written with string unions for CHECK columns; if you regenerate with
  `npx supabase gen types typescript --project-id <ref> --schema membership > src/lib/supabase/types.ts`, re-add the exported helper types at the bottom and `MemberStatus`/`OrgRole`/`OrganizationSettings`).
- Server code must check access with `requireUser()` / `requireRole("admin")` from `@/lib/auth/session`; the proxy check is only optimistic.
- Two kinds of roles: `user_roles` / `is_admin()` = **platform** admin (SaaS operators, read-only across orgs). `org_roles` = **org officers** (`owner`, `admin`, `treasurer`) per organization. Users without a `user_roles` row are `member` at platform level.
- Data model, functions and access rules: see "Data model" in `README.md` and each module's `docs/modules/<KEY>.md`. Helpers for status rules and money: `src/lib/domain/`.
- New public routes must be added to `PUBLIC_ROUTES` in `src/lib/routes.ts` (and must never expose private data).

## Rules
- **Fake data only.** Seeds, tests, screenshots and fixtures use invented names/emails (`@example.com`). No real member, client or employee data (RA 10173).
- **No secrets in code.** Read config from env via `src/lib/env.ts`; add every new variable to `.env.example` with a placeholder.
- **Emails are never sent.** Write them to the `outbox` table (status `queued`); a viewer page shows them. Only org officers may insert outbox rows from the client. Member-triggered emails (application received, proof submitted, ...) are written by server code (after its own checks) or a SECURITY DEFINER function that reads the recipient from the database; never let a member choose `to_email`.
- **Audit log is append-only.** Write it only with `supabase.rpc("log_audit", { org_id, action, target_table, target_id, before, after })`; the function sets `actor_id = auth.uid()`. Direct inserts, updates and deletes are denied.
- **Invoices:** one live (`open`/`paid`) invoice per member per `period_start` (unique index). Void or waive the old invoice before issuing a replacement; handle the unique-violation error (23505) in renewal jobs.
- **Files go to Storage buckets** `org-logos` (public, `<org_id>/<file>`), `member-photos`, `payment-proofs`, `custom-field-files` (private, `<org_id>/<member_id>/<file>`). The first folder must be the org id and the second the member id, or RLS denies the upload. Limits: logos/photos 2 MB jpg/png/webp; proofs 5 MB jpg/png/pdf; custom-field files 5 MB jpg/png/webp/pdf. Details: README "Storage buckets".
- **Money is integer centavos** (`*_centavos` columns, `number` in TS). Never store pesos or floats. Display with `formatPhp()` and parse input with `parsePhp()` from `@/lib/domain/money`.
- **Sequential numbers** (`member_no`, `invoice_no`, `receipt_no`) come only from `membership.next_number(org, counter)` (atomic, per org). Never use `max()+1` or `count()`.
- **Member status** changes must follow the lifecycle (`canTransition()` in `@/lib/domain/member-status`, enforced by a DB trigger). Use `rpc("change_member_status", ...)` to record a reason.
- **Dependencies: MIT / Apache-2.0 / BSD / ISC only.** No GPL/AGPL (CI license check fails the PR). Prefer what is already installed. Exception (approved by the organizer): MPL-2.0 is allowed for **dev-only, unmodified** test tools, such as `@axe-core/playwright` and `axe-core` (in `devDependencies`, never in the production build). Say so in the PR description.
- Money is PHP (₱); dates/times use Asia/Manila.
- Stay inside your task's scope. When you build a page, replace its `<PlaceholderPage />` and keep the nav entry in `src/config/navigation.ts`.
- UI: shadcn/ui components + Tailwind tokens (`bg-primary`, `text-muted-foreground`, `bg-brand`); no hardcoded colors. Mobile-first, check 375px and 1440px. Labels on inputs, `aria-label` on icon-only buttons, visible focus.

## Avoiding merge conflicts (many people work at once)
- **Pull before you continue.** After every merge to `main`, the "Keep PRs up to date" workflow merges `main` into each open PR branch (and resolves conflicts with Claude when needed). Run `git pull` on your branch before making more changes, and never force-push over those commits.
- **Update from `main` first.** Before opening the PR, and again before clicking "Fixes pushed": `git fetch origin && git merge origin/main`, resolve any conflicts, then rerun all checks. Never open a PR that GitHub shows as "has conflicts".
- **Migration file names use the current UTC time**, never `000000`: `supabase/migrations/$(date -u +%Y%m%d%H%M%S)_short_name.sql`. No two files may share the number (Supabase identifies migrations by it). If, after updating from `main`, another migration has the same number as yours, rename yours to a later time and update every reference to it.
- **SQL tests go in a new file** `supabase/tests/<topic>.test.sql` that starts with a comment saying what it checks; never append to another task's test file. `bash supabase/tests/run.sh` runs every `*.test.sql` file automatically, so README needs no change.
- **Document your module in its own file, not README.** Screens, rules, new tables and functions, and SQL tests go in `docs/modules/<KEY>.md` (for example `docs/modules/MEM-05.md`; create it if missing). Edit `README.md` only for project-wide changes (setup steps, scripts, env vars), and add a line rather than rewriting one.
- **Shared code files: add, don't rewrite.** In `src/lib/supabase/types.ts` add new tables and functions as their own blocks; don't reorder or reformat existing ones. In `src/config/navigation.ts` change only your own entries. Import from the module file directly (for example `@/lib/domain/member-list`) instead of adding lines to `src/lib/domain/index.ts`. Change `next.config.ts` only when the task truly needs it, and say why in the PR.

## Before opening a PR
```
npm run lint && npm run typecheck && npm test && npm run build
```
All must pass (CI runs the same plus a license check). Build must work with placeholder env values: no network calls at build time. If you touched SQL, also run `bash supabase/tests/run.sh` locally.

## Git
- Branch: `feat/mem-XX-short-name` (or `fix/...`). Never push to `main`.
- Conventional Commits: `feat: add membership levels CRUD (MEM-03)`, `fix: ...`, `chore: ...`, `test: ...`, `docs: ...`.
- PR title `[MEM-XX] <issue title>`, body includes `Closes #<n>`.
