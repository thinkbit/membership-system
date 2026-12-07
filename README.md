# Membership System

Membership management for professional bodies: applications, grades, dues, renewals, CPD tracking and a public member register. See [SCOPE.md](SCOPE.md) for the product scope and [CLAUDE.md](CLAUDE.md) for code conventions.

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

### Google Cloud OAuth client

Google Cloud Console → APIs & Services → Credentials → Create OAuth client ID → *Web application*:
- Authorized redirect URI: `https://<project-ref>.supabase.co/auth/v1/callback`
- OAuth consent screen: User type **Internal** (limits sign-in to your Workspace).

Copy the Client ID and Secret into the Supabase Google provider settings, not into this repo.

## How auth works

- `/login` → "Continue with Google" (server action, `hd=<ALLOWED_EMAIL_DOMAIN>` hint).
- `/auth/callback` exchanges the code, then **checks the email domain server-side**; other domains are signed out and sent to `/login?error=domain`.
- `src/proxy.ts` refreshes the session on every request, redirects signed-out users to `/login`, and returns a 403 page for `/admin/*` unless `membership.user_roles.role = 'admin'`.
- Public routes (no sign-in): `/apply`, `/directory`, `/verify/*`.
- Server helpers: `getCurrentUser()`, `requireUser()`, `requireRole("admin")` in `src/lib/auth/session.ts`.

Note: Supabase still creates an `auth.users` row for a rejected domain before the callback signs it out. Such users can't use the app. To block them at sign-up too, set the Google consent screen to Internal (above) or add a Supabase "Before User Created" auth hook.

## Deploying (Vercel)

Import the repo, set the four env variables above in Project Settings → Environment Variables (Production and Preview), and deploy. CI builds with placeholder values, so real keys exist only in Vercel.
