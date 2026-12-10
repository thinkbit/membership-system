# MEM-02 Sign-in & roles

## Officer 2FA, account claim, sign-out everywhere (MEM-02-2)

- **Officer 2FA (authenticator app).** Anyone with an `org_roles` row (owner, admin, treasurer) must pass TOTP 2FA before any officer page. `getOrganizationBySlug()` in `src/lib/orgs.ts` calls `requireOfficerMfa()` (`src/lib/auth/mfa.ts`) whenever the caller's access to the org is an officer role, so every `/o/[slug]/*` page, layout and server action is covered. No authenticator yet → `/mfa/setup` (QR code + setup key, then the first code); enrolled but this session has not passed 2FA (`aal1`) → `/mfa/verify`. A wrong code keeps the session at `aal1`. Members without an officer role are never sent there (`/mfa/*` redirects them back). The rules are pure functions in `src/lib/auth/mfa-rules.ts`. Locally, `supabase/config.jsonc` enables TOTP; in the shared project turn on Authentication → Multi-Factor → Authenticator app (TOTP).
- **Account claim.** Right after every sign-in (email code and Google callback) the server calls `claim_my_memberships()` (`src/lib/auth/claim.ts`): a member an officer imported as `juan@example.com` is linked to the account that signs in with that **confirmed** email, at most one row per org. The dashboard's "Your memberships" section lists the linked memberships.
- **Sign out on all devices** (user menu) calls `signOut({ scope: "global" })`, which ends every session of the user. Other browsers are signed out on their next page load, because `requireUser()` validates the session with the Auth server (`getUser()`), not only the cookie. Plain "Sign out" now ends only the current browser's session.
- Platform admins (`user_roles`) are not org officers and are not asked for 2FA by this stage.

## SQL tests

- `account_claim.test.sql`: `claim_my_memberships()` links only unclaimed rows matching the confirmed email, never a second row in the same org.
- `org_roles_access.test.sql` (MEM-02-3): who sees which `org_roles` rows (own rows only, unless an officer of that org; platform admins read all, anon none); an admin cannot grant, change, hand over or remove the owner role; treasurers, members and platform admins cannot write roles; no writes across orgs; an org never loses its last owner (delete or demote), while deleting the whole org still works; a member cannot link a member row to themselves without `claim_my_memberships()`.

## Tests and security check (MEM-02-3)

- **Unit tests.** `src/lib/auth/role-guard.test.ts`: every org guard (`canManageOrganization`, `canManageLevels`, `canReviewApplications`, `canViewApplications`, `canViewMembers`, `canViewDashboard`, `isOfficerRole`) for owner, admin, treasurer, member, platform admin and outsider, plus the "officers need 2FA, members never" rule. `src/lib/auth/guards.server.test.ts`: `requireUser`/`requireRole` per platform role, `requireOfficerMfa`, and `getOrganizationBySlug` sending each officer role to `/mfa/setup` or `/mfa/verify` until 2FA is passed.
- **Officer pages and actions return HTTP 403.** `src/app/(app)/o/[slug]/officer-access.test.ts` calls every officer page and the organization settings actions as each role without access: all answer `forbidden()` (403) before reading or writing anything. 2FA for officers is enforced in `getOrganizationBySlug()`, which every one of them calls first.
- **Sign-in.** `src/app/auth/actions.test.ts`: "code sent" and "wrong code" look the same whether or not the email has an account (`shouldCreateUser: true`, Supabase error details never shown), and every input is validated on the server before Supabase is called. `src/app/auth/callback/route.test.ts`: the callback redirects only to paths on this site and enforces the email domain.
- **End to end.** `e2e/sign-in-roles.spec.ts`: the seeded member `alumni.member@example.com` signs in with an email code, sees "Your memberships", and gets the 403 page (HTTP 403) on `/o/sample-alumni/settings` and `/admin/members`. Needs `npm run db:reset` and `ALLOWED_EMAIL_DOMAIN` including `example.com`.
- **Fixes in this stage** (each with a test that fails without it):
  - Open redirect: `safeNextPath()` let `/<tab>/evil.example` through; URL parsers drop the tab, so it became `//evil.example`. Control characters are now rejected, and the result must resolve to this site.
  - Officer pages (`settings`, `setup`, `members`, `members/[memberId]`, `levels/new`, `levels/[levelId]/edit`) redirected non-officers to `/forbidden` (HTTP 307, then 200); they now call `forbidden()` (HTTP 403), like the applications page.
  - Organization settings actions (`saveBranding`, `saveMembershipYear`, `inviteOfficer`) answered a non-manager with a normal form message; they now return HTTP 403, and a non-string slug argument is rejected.
