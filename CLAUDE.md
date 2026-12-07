# CLAUDE.md: Membership System

Conventions for Claude Code (and humans) working in this repo. Read `SCOPE.md` and your GitHub issue first.

@AGENTS.md

## Stack
- Next.js 16 (App Router, `src/` dir) + React 19 + TypeScript strict
- Tailwind CSS v4 + shadcn/ui (new-york style, Radix primitives, lucide icons)
- Supabase (Postgres + Auth with Google + Storage) via `@supabase/ssr`
- Vitest for unit tests, ESLint (eslint-config-next), Node 22, npm (commit `package-lock.json`)
- zod is installed: validate every form/action input on the server with it

## Folder structure
```
src/
  app/
    (app)/            signed-in area, wrapped in the app shell (header + sidebar)
      admin/          admin-only pages (proxy + admin/layout.tsx both enforce role)
    (public)/         no sign-in: /apply, /directory, /verify/[memberNo]
    auth/             Google sign-in/sign-out server actions + /auth/callback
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
  proxy.ts            Next 16 name for middleware.ts: session refresh + route protection
supabase/migrations/  SQL migrations (timestamped, never edit a merged one; add a new file)
```

## Supabase
- Import clients only from `@/lib/supabase/{client,server}`. Never call `createClient` from `@supabase/supabase-js` directly in app code.
- All tables live in schema `membership`; the clients default to it, so `supabase.from("members")` targets `membership.members`.
- Every new table: `alter table ... enable row level security;` plus explicit policies. Use `membership.is_admin()` in policies for admin access.
- After changing SQL, regenerate `src/lib/supabase/types.ts`:
  `npx supabase gen types typescript --project-id <ref> --schema membership > src/lib/supabase/types.ts`
- Server code must check access with `requireUser()` / `requireRole("admin")` from `@/lib/auth/session`; the proxy check is only optimistic.
- Users without a `user_roles` row are `member`. Roles: `admin`, `member`.
- New public routes must be added to `PUBLIC_ROUTES` in `src/lib/routes.ts` (and must never expose private data).

## Rules
- **Fake data only.** Seeds, tests, screenshots and fixtures use invented names/emails (`@example.com`). No real member, client or employee data (RA 10173).
- **No secrets in code.** Read config from env via `src/lib/env.ts`; add every new variable to `.env.example` with a placeholder.
- **Emails are never sent.** Write them to the `outbox` table (created in MEM-05, viewer in MEM-10).
- **Dependencies: MIT / Apache-2.0 / BSD / ISC only.** No GPL/AGPL (CI license check fails the PR). Prefer what is already installed.
- Money is PHP (₱); dates/times use Asia/Manila.
- Stay inside your task's scope. When you build a page, replace its `<PlaceholderPage />` and keep the nav entry in `src/config/navigation.ts`.
- UI: shadcn/ui components + Tailwind tokens (`bg-primary`, `text-muted-foreground`, `bg-brand`); no hardcoded colors. Mobile-first, check 375px and 1440px. Labels on inputs, `aria-label` on icon-only buttons, visible focus.

## Before opening a PR
```
npm run lint && npm run typecheck && npm test && npm run build
```
All must pass (CI runs the same plus a license check). Build must work with placeholder env values: no network calls at build time.

## Git
- Branch: `feat/mem-XX-short-name` (or `fix/...`). Never push to `main`.
- Conventional Commits: `feat: add grades CRUD (MEM-07)`, `fix: ...`, `chore: ...`, `test: ...`, `docs: ...`.
- PR title `[MEM-XX] <issue title>`, body includes `Closes #<n>`.
