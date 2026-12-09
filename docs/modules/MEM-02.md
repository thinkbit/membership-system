# MEM-02 Sign-in & roles

## Officer 2FA, account claim, sign-out everywhere (MEM-02-2)

- **Officer 2FA (authenticator app).** Anyone with an `org_roles` row (owner, admin, treasurer) must pass TOTP 2FA before any officer page. `getOrganizationBySlug()` in `src/lib/orgs.ts` calls `requireOfficerMfa()` (`src/lib/auth/mfa.ts`) whenever the caller's access to the org is an officer role, so every `/o/[slug]/*` page, layout and server action is covered. No authenticator yet → `/mfa/setup` (QR code + setup key, then the first code); enrolled but this session has not passed 2FA (`aal1`) → `/mfa/verify`. A wrong code keeps the session at `aal1`. Members without an officer role are never sent there (`/mfa/*` redirects them back). The rules are pure functions in `src/lib/auth/mfa-rules.ts`. Locally, `supabase/config.jsonc` enables TOTP; in the shared project turn on Authentication → Multi-Factor → Authenticator app (TOTP).
- **Account claim.** Right after every sign-in (email code and Google callback) the server calls `claim_my_memberships()` (`src/lib/auth/claim.ts`): a member an officer imported as `juan@example.com` is linked to the account that signs in with that **confirmed** email, at most one row per org. The dashboard's "Your memberships" section lists the linked memberships.
- **Sign out on all devices** (user menu) calls `signOut({ scope: "global" })`, which ends every session of the user. Other browsers are signed out on their next page load, because `requireUser()` validates the session with the Auth server (`getUser()`), not only the cookie. Plain "Sign out" now ends only the current browser's session.
- Platform admins (`user_roles`) are not org officers and are not asked for 2FA by this stage.

## SQL tests

- `account_claim.test.sql`: `claim_my_memberships()` links only unclaimed rows matching the confirmed email, never a second row in the same org.
