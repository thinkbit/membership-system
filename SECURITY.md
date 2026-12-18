# Security

Security rules and the results of the MEM-SEC security pass (December 2026) for the whole app. Module-specific rules stay in `docs/modules/<KEY>.md`; this file covers what applies everywhere. Keep it up to date when you add a table, a bucket, a public form or a dependency.

**Report a suspected security incident or data breach** to the IS&T Team (ist@thinkbitsolutions.com) at once. Do not open a public issue for it.

## Summary

| Area | Rule | Where | Checked by |
|---|---|---|---|
| Security headers | Every response sends `Content-Security-Policy` (with `frame-ancestors 'none'`), `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy` | `src/lib/security-headers.ts`, `next.config.ts`, `src/lib/supabase/middleware.ts` | `src/lib/security-headers.test.ts` |
| Rate limits | Sign-in and every public form: 10 attempts per network per minute; the 11th is refused with "Too many attempts from your network. Wait a minute, then try again." | `src/lib/rate-limit.ts`, `membership.hit_rate_limit()` | `src/lib/rate-limit.test.ts`, `src/app/auth/actions.rate-limit.test.ts`, `src/app/(public)/o/[slug]/join/actions.rate-limit.test.ts`, `src/app/(public)/o/[slug]/directory/page.rate-limit.test.tsx`, `supabase/tests/security_hardening.test.sql` |
| RLS | Every table in schema `membership` has RLS on and at least one policy (list below) | migrations | `supabase/tests/security_hardening.test.sql` (fails for any new table without RLS or a policy), `src/lib/security-docs.test.ts` (fails when a table is missing from this file) |
| Storage | Every bucket is private, with a size limit and a type allow-list enforced by Storage, and the server checks size and real file type (magic bytes) before uploading | migrations, upload actions | `supabase/tests/security_hardening.test.sql`, `src/lib/org-logo.test.ts`, module tests |
| Dependencies | `npm audit`: no high or critical issues | `package-lock.json` | `npm audit` (see "Dependency audit") |
| Logs | No email, phone number, token or request body in a log line | `src/lib/log.ts` | `src/lib/log.test.ts` (scans every `console.*` call), `supabase/tests/security_hardening.test.sql` (no `sqlerrm` in `RAISE WARNING`) |

## Security headers

Built in one place, `src/lib/security-headers.ts`, and applied twice so no response can skip them:

- `next.config.ts` `headers()` adds them to every path (`/:path*`): pages, route handlers, `_next` assets, static files;
- the proxy (`src/lib/supabase/middleware.ts`) sets them on every response it builds itself: redirects to `/login`, the 403 rewrite for `/admin`, and session refreshes.

| Header | Value |
|---|---|
| `Content-Security-Policy` | `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: <supabase>; font-src 'self' data:; connect-src 'self' <supabase> <supabase wss>; form-action 'self' <supabase> https://accounts.google.com; frame-src 'none'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; worker-src 'self' blob:; manifest-src 'self'; upgrade-insecure-requests` (`<supabase>` = the origin of `NEXT_PUBLIC_SUPABASE_URL`; `next dev` adds `'unsafe-eval'` and drops `upgrade-insecure-requests`) |
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains` |
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `DENY` (old browsers; `frame-ancestors 'none'` is the real rule) |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), payment=(), usb=()` |
| `Cross-Origin-Opener-Policy` | `same-origin` |

`poweredByHeader` is off (no `X-Powered-By: Next.js`).

**Why `'unsafe-inline'` for scripts:** Next.js inlines its bootstrap scripts. Removing `'unsafe-inline'` needs a per-request nonce, which forces every page to render dynamically (no static pages, no CDN caching). Every page already escapes user content through React and none uses `dangerouslySetInnerHTML` with user data, so the policy still blocks foreign script sources, framing, plugins, `<base>` tricks and posting forms to other sites. Moving to a nonce-based policy is a possible follow-up.

## Rate limits

`checkRateLimit(action, headers)` in `src/lib/rate-limit.ts` runs **before** the work is done (before Supabase sends a code, checks a code, starts Google sign-in, or before an application is read or saved).

| Action | Where | Limit | When refused |
|---|---|---|---|
| `sign_in_code` | `/login` "Email me a sign-in code" and "Send a new code" (`sendEmailCode`) | 10 / minute / network | Back to `/login` with "Too many attempts from your network. Wait a minute, then try again." (code step kept for "Send a new code") |
| `sign_in_verify` | `/login` code check (`verifyEmailCode`) | 10 / minute / network | Stays on the code step with the same message |
| `sign_in_google` | `/login` "Continue with Google" (`signInWithGoogle`) | 10 / minute / network | Back to `/login` with the same message |
| `join` | `/o/<slug>/join` submit (`submitApplication`) | 10 / minute / network | Form shows the same message; what was typed is kept. The MEM-04 limits (3 per email per org per day, 30 per org per 10 minutes) still apply |
| `directory_search` | `/o/<slug>/directory` searches, filters and pages after the first | 10 / minute / network | "Too many searches" notice with a link back to the directory; nobody is listed. The plain first page is not counted |
| (MEM-08-3) | `/o/<slug>/verify/<member no>` lookups | 30 / 10 minutes / network | "Too many checks" page (`membership.verify_member`) |

How it works:

- **Network** = the client IP from `x-nf-client-connection-ip` (set by Netlify), else the first `x-forwarded-for` entry, else `x-real-ip` (`clientIp()` in `src/lib/verify-rate-limit.ts`).
- The counter lives in Postgres (`membership.rate_limits`, one row per action, key and minute), so the limit holds across serverless instances. `membership.hit_rate_limit(action, client_key)` adds one and returns `false` from the 11th attempt in the same minute. The limit per action is fixed in SQL; a caller cannot pick its own.
- The key is an HMAC-SHA256 of `action:ip` keyed with `RATE_LIMIT_SECRET` (server-only env var). Raw IP addresses never reach the database (RA 10173 data minimisation), and nobody without the secret can work out another visitor's key to lock them out. Rows older than an hour are deleted on every call.
- If the database cannot be reached, a per-instance in-memory counter with the same limit takes over, so an outage never turns the limit off.

Known limits: `hit_rate_limit()` is callable with the public anon key (server code calls it with the visitor's session), so someone calling it directly can add counter rows, but cannot raise a limit or skip the check in the app. The in-memory fallback counts per server instance only.

## RLS audit

Every table in schema `membership` has RLS **on**, and every table has at least one policy. `supabase/tests/security_hardening.test.sql` checks both for **all** tables, so a future table without RLS or a policy fails the SQL tests. Policies use the helpers `has_org_role()`, `is_org_member()`, `is_my_member()`, `is_my_invoice()`, `is_admin()` (all SECURITY DEFINER with `search_path = ''`).

Commands without a policy are denied. Several tables are written only by SECURITY DEFINER functions (for example `audit_log` by `log_audit()`, `member_status_history` by a trigger, `org_counters` by `next_number()`, `receipts` and payment decisions by `confirm_payment()`), and table grants narrow access further (for example no `anon` grants on member, finance or log tables).

### Tables

| Table | Org-scoped | Who reads | Who writes (directly) |
|---|---|---|---|
| `announcement_recipients` | yes | org owner/admin, the recipient member, platform admin | nobody (written by `send_announcement()`) |
| `announcements` | yes | org owner/admin; members once sent to them; platform admin | org owner/admin (delete only drafts) |
| `applications` | yes | org owner/admin, the applicant's own profile, platform admin | anyone may insert a `submitted` application (public join form, checked by policy); owner/admin update/delete |
| `audit_log` | yes | org owner, platform admin | nobody (only `log_audit()`) |
| `custom_fields` | yes | everyone (join form labels only) | org owner/admin |
| `email_templates` | yes | org owner/admin, platform admin | org owner/admin |
| `invoices` | yes | org officers, the member, platform admin | org officers (owner/admin/treasurer) |
| `member_status_history` | yes | org officers, the member, platform admin | nobody (trigger) |
| `members` | yes | the member (own row), org officers, platform admin | owner/admin insert/delete; officers or the member update (column rules and the status lifecycle are enforced by triggers) |
| `membership_levels` | yes | everyone: active levels; org members and platform admin: all | org owner/admin (never deleted, archived) |
| `org_counters` | yes | org officers, platform admin | nobody (only `next_number()`) |
| `org_invites` | yes | org owner/admin, platform admin | nobody (invite functions) |
| `org_roles` | yes | the officer (own row), org officers, platform admin | org owner/admin (only owners manage owner rows) |
| `organizations` | (tenant) | org members, platform admin (public fields through the view `public_organizations`) | platform admin insert (users create orgs with `create_organization()`); owner/admin update; owner delete |
| `outbox` | yes | org owner/admin, platform admin | org officers insert `queued` rows; owner/admin update/delete |
| `payments` | yes | org officers, the paying member, platform admin | org officers insert `pending`; members submit through `submit_payment()`; decisions through `confirm_payment()` / `reject_payment()` |
| `profiles` | no | own profile, platform admin, and anyone who can see that person's member or officer row under RLS (officers of the person's org, fellow officers) | own profile only |
| `rate_limits` | no | nobody (deny-all policy, no grants) | nobody (only `hit_rate_limit()`) — **MEM-SEC** |
| `receipts` | yes | org officers, the paying member, platform admin | nobody (`confirm_payment()`) |
| `renewal_reminders` | yes | org officers, platform admin | nobody (renewal job functions) |
| `renewal_runs` | yes | org officers, platform admin | nobody (renewal job functions) |
| `user_roles` | no | own row, platform admin | platform admin |
| `verify_rate_limits` | no | nobody (deny-all policy, no grants) | nobody (only `verify_member()`) — policy added by **MEM-SEC** (it had RLS on but no policy) |

View `public_organizations` (owner rights, read by `anon`): only public org fields (slug, name, logo path, brand colour, membership year, directory on/off). It never exposes members, finance or settings.

### Policies

Generated from `pg_policies` after applying every migration (expressions shortened: `membership.` and `::text` removed). "officers" = `['owner', 'admin', 'treasurer']`.

| Table | Policy | Command | Roles | Rule |
|---|---|---|---|---|
| `announcement_recipients` | `announcement_recipients_select` | SELECT | authenticated | `(has_org_role(org_id, ['owner', 'admin']) OR is_my_member(member_id) OR is_admin())` |
| `announcements` | `announcements_delete_drafts_managers` | DELETE | authenticated | `((sent_at IS NULL) AND has_org_role(org_id, ['owner', 'admin']))` |
| `announcements` | `announcements_insert_managers` | INSERT | authenticated | `has_org_role(org_id, ['owner', 'admin'])` |
| `announcements` | `announcements_select_managers_or_recipients` | SELECT | authenticated | `(has_org_role(org_id, ['owner', 'admin']) OR ((sent_at IS NOT NULL) AND is_announcement_recipient(id)) OR is_admin())` |
| `announcements` | `announcements_update_managers` | UPDATE | authenticated | `has_org_role(org_id, ['owner', 'admin'])` |
| `applications` | `applications_delete_managers` | DELETE | authenticated | `has_org_role(org_id, ['owner', 'admin'])` |
| `applications` | `applications_insert_managers` | INSERT | authenticated | `has_org_role(org_id, ['owner', 'admin'])` |
| `applications` | `applications_insert_public` | INSERT | anon, authenticated | `((status = 'submitted') AND (reviewer_id IS NULL) AND (decided_at IS NULL) AND (notes IS NULL) AND (member_id IS NULL) AND (consent_at IS NOT NULL) AND (privacy_notice_version IS NOT NULL) AND ((profile_id IS NULL) OR...` |
| `applications` | `applications_select_managers_or_own` | SELECT | authenticated | `(((profile_id IS NOT NULL) AND (profile_id = ( SELECT auth.uid() AS uid))) OR has_org_role(org_id, ['owner', 'admin']) OR is_admin())` |
| `applications` | `applications_update_managers` | UPDATE | authenticated | `has_org_role(org_id, ['owner', 'admin'])` |
| `audit_log` | `audit_log_select_owners` | SELECT | authenticated | `(has_org_role(org_id, ['owner']) OR is_admin())` |
| `custom_fields` | `custom_fields_delete_managers` | DELETE | authenticated | `has_org_role(org_id, ['owner', 'admin'])` |
| `custom_fields` | `custom_fields_insert_managers` | INSERT | authenticated | `has_org_role(org_id, ['owner', 'admin'])` |
| `custom_fields` | `custom_fields_select_public` | SELECT | anon, authenticated | `true` |
| `custom_fields` | `custom_fields_update_managers` | UPDATE | authenticated | `has_org_role(org_id, ['owner', 'admin'])` |
| `email_templates` | `email_templates_delete_managers` | DELETE | authenticated | `has_org_role(org_id, ['owner', 'admin'])` |
| `email_templates` | `email_templates_insert_managers` | INSERT | authenticated | `has_org_role(org_id, ['owner', 'admin'])` |
| `email_templates` | `email_templates_select_managers` | SELECT | authenticated | `(has_org_role(org_id, ['owner', 'admin']) OR is_admin())` |
| `email_templates` | `email_templates_update_managers` | UPDATE | authenticated | `has_org_role(org_id, ['owner', 'admin'])` |
| `invoices` | `invoices_delete_finance` | DELETE | authenticated | `has_org_role(org_id, ['owner', 'admin', 'treasurer'])` |
| `invoices` | `invoices_insert_finance` | INSERT | authenticated | `has_org_role(org_id, ['owner', 'admin', 'treasurer'])` |
| `invoices` | `invoices_select_officers_or_own` | SELECT | authenticated | `(has_org_role(org_id, ['owner', 'admin', 'treasurer']) OR is_my_member(member_id) OR is_admin())` |
| `invoices` | `invoices_update_finance` | UPDATE | authenticated | `has_org_role(org_id, ['owner', 'admin', 'treasurer'])` |
| `member_status_history` | `member_status_history_select_officers_or_own` | SELECT | authenticated | `(has_org_role(org_id, ['owner', 'admin', 'treasurer']) OR is_my_member(member_id) OR is_admin())` |
| `members` | `members_delete_managers` | DELETE | authenticated | `has_org_role(org_id, ['owner', 'admin'])` |
| `members` | `members_insert_managers` | INSERT | authenticated | `has_org_role(org_id, ['owner', 'admin'])` |
| `members` | `members_select_officers_or_own` | SELECT | authenticated | `((profile_id = ( SELECT auth.uid() AS uid)) OR has_org_role(org_id, ['owner', 'admin', 'treasurer']) OR is_admin())` |
| `members` | `members_update_officers_or_own` | UPDATE | authenticated | `((profile_id = ( SELECT auth.uid() AS uid)) OR has_org_role(org_id, ['owner', 'admin', 'treasurer']))` |
| `membership_levels` | `membership_levels_insert_managers` | INSERT | authenticated | `has_org_role(org_id, ['owner', 'admin'])` |
| `membership_levels` | `membership_levels_select_active_public` | SELECT | anon, authenticated | `active` |
| `membership_levels` | `membership_levels_select_org` | SELECT | authenticated | `(is_org_member(org_id) OR is_admin())` |
| `membership_levels` | `membership_levels_update_managers` | UPDATE | authenticated | `has_org_role(org_id, ['owner', 'admin'])` |
| `org_counters` | `org_counters_select_officers` | SELECT | authenticated | `(has_org_role(org_id, ['owner', 'admin', 'treasurer']) OR is_admin())` |
| `org_invites` | `org_invites_select_managers` | SELECT | authenticated | `(has_org_role(org_id, ['owner', 'admin']) OR is_admin())` |
| `org_roles` | `org_roles_delete_managers` | DELETE | authenticated | `(has_org_role(org_id, ['owner', 'admin']) AND ((role <> 'owner') OR has_org_role(org_id, ['owner'])))` |
| `org_roles` | `org_roles_insert_managers` | INSERT | authenticated | `(has_org_role(org_id, ['owner', 'admin']) AND ((role <> 'owner') OR has_org_role(org_id, ['owner'])))` |
| `org_roles` | `org_roles_select_officers_or_own` | SELECT | authenticated | `((profile_id = ( SELECT auth.uid() AS uid)) OR has_org_role(org_id, ['owner', 'admin', 'treasurer']) OR is_admin())` |
| `org_roles` | `org_roles_update_managers` | UPDATE | authenticated | `(has_org_role(org_id, ['owner', 'admin']) AND ((role <> 'owner') OR has_org_role(org_id, ['owner'])))` |
| `organizations` | `organizations_delete_owner` | DELETE | authenticated | `has_org_role(id, ['owner'])` |
| `organizations` | `organizations_insert_platform_admin` | INSERT | authenticated | `is_admin()` |
| `organizations` | `organizations_select_member_or_platform_admin` | SELECT | authenticated | `(is_org_member(id) OR is_admin())` |
| `organizations` | `organizations_update_managers` | UPDATE | authenticated | `has_org_role(id, ['owner', 'admin'])` |
| `outbox` | `outbox_delete_managers` | DELETE | authenticated | `has_org_role(org_id, ['owner', 'admin'])` |
| `outbox` | `outbox_insert_officers_queued` | INSERT | authenticated | `((status = 'queued') AND (sent_at IS NULL) AND has_org_role(org_id, ['owner', 'admin', 'treasurer']))` |
| `outbox` | `outbox_select_managers` | SELECT | authenticated | `(has_org_role(org_id, ['owner', 'admin']) OR is_admin())` |
| `outbox` | `outbox_update_managers` | UPDATE | authenticated | `has_org_role(org_id, ['owner', 'admin'])` |
| `payments` | `payments_insert_finance` | INSERT | authenticated | `(has_org_role(org_id, ['owner', 'admin', 'treasurer']) AND (status = 'pending') AND (confirmed_by IS NULL) AND (confirmed_at IS NULL) AND (rejected_reason IS NULL))` |
| `payments` | `payments_select_officers_or_own` | SELECT | authenticated | `(has_org_role(org_id, ['owner', 'admin', 'treasurer']) OR is_my_invoice(invoice_id) OR is_admin())` |
| `profiles` | `profiles_insert_own` | INSERT | authenticated | `(id = ( SELECT auth.uid() AS uid))` |
| `profiles` | `profiles_select_own_or_related` | SELECT | authenticated | `((id = ( SELECT auth.uid() AS uid)) OR is_admin() OR (EXISTS ( SELECT 1 FROM members m WHERE (m.profile_id = profiles.id))) OR (EXISTS ( SELECT 1 FROM org_roles r WHERE (r.profile_id = profiles.id))))` |
| `profiles` | `profiles_update_own` | UPDATE | authenticated | `(id = ( SELECT auth.uid() AS uid))` |
| `rate_limits` | `rate_limits_no_api_access` | ALL (restrictive) | public | `false` |
| `receipts` | `receipts_select_officers_or_own` | SELECT | authenticated | `(has_org_role(org_id, ['owner', 'admin', 'treasurer']) OR (EXISTS ( SELECT 1 FROM payments p WHERE ((p.id = receipts.payment_id) AND is_my_invoice(p.invoice_id)))) OR is_admin())` |
| `renewal_reminders` | `renewal_reminders_select_officers` | SELECT | authenticated | `(has_org_role(org_id, ['owner', 'admin', 'treasurer']) OR is_admin())` |
| `renewal_runs` | `renewal_runs_select_officers` | SELECT | authenticated | `(has_org_role(org_id, ['owner', 'admin', 'treasurer']) OR is_admin())` |
| `user_roles` | `user_roles_delete_admin` | DELETE | authenticated | `is_admin()` |
| `user_roles` | `user_roles_insert_admin` | INSERT | authenticated | `is_admin()` |
| `user_roles` | `user_roles_select_own_or_admin` | SELECT | authenticated | `((user_id = ( SELECT auth.uid() AS uid)) OR is_admin())` |
| `user_roles` | `user_roles_update_admin` | UPDATE | authenticated | `is_admin()` |
| `verify_rate_limits` | `verify_rate_limits_no_api_access` | ALL (restrictive) | public | `false` |

## Storage buckets

All four buckets are **private** (MEM-SEC made `org-logos` private; it was public). Storage refuses files over the size limit or of another type (`file_size_limit`, `allowed_mime_types` on `storage.buckets`), and every upload action checks the size and the real type from the file's first bytes on the server before uploading.

| Bucket | Public | Size limit | Types | Server-side check | Read |
|---|---|---|---|---|---|
| `org-logos` | no | 2 MB | jpg, png, webp | `validateLogoFile()` + `sniffImageType()` (`src/app/(app)/o/[slug]/actions.ts`) | anyone: only an org's **current** logo, through a 1-hour signed URL (`getOrgLogoUrl()`); org owner/admin: all their org's logos |
| `member-photos` | no | 2 MB | jpg, png, webp | `validatePhotoFile()` + `sniffImageType()` (`src/app/(app)/profile/actions.ts`) | the member, officers of that org, platform admin |
| `payment-proofs` | no | 5 MB | jpg, png, pdf | `validateProofFile()` + `sniffProofType()` (`src/app/(app)/invoices/actions.ts`) | the member, officers of that org, platform admin |
| `custom-field-files` | no | 5 MB | jpg, png, webp, pdf | `CUSTOM_FIELD_FILE_MAX_BYTES` + `sniffCustomFieldFileType()` (`src/app/(public)/o/[slug]/join/actions.ts`) | the member, officers of that org (applicant files: owner/admin only) |

Storage policies on `storage.objects` (paths must start with the org id; see README "Storage buckets"):

| Bucket | Policies |
|---|---|
| `org-logos` | `org_logos_select_current_or_managers` (select: `is_current_org_logo(name)`, or owner/admin of the folder's org, or platform admin), `org_logos_insert_managers`, `org_logos_update_managers`, `org_logos_delete_managers` (owner/admin of the folder's org) |
| `member-photos` | `member_photos_select_own_or_officers`, `member_photos_insert_own`, `member_photos_update_own`, `member_photos_delete_own` |
| `payment-proofs` | `payment_proofs_select_own_or_officers`, `payment_proofs_insert_own` (no update/delete) |
| `custom-field-files` | `custom_field_files_select_own_or_officers`, `custom_field_files_insert_own`, `custom_field_files_insert_application` (public join form, only `<org>/applications/<application id>/<field id>.<ext>` for 15 minutes), `custom_field_files_select_application_managers` |

## Dependency audit

`npm audit` on 2026-12-18 (585 packages, `package-lock.json` at the MEM-SEC commit): **0 vulnerabilities** (0 critical, 0 high, 0 moderate, 0 low). Nothing to explain. Run `npm audit` again before each release; CI's license check keeps GPL/AGPL out.

## Logging

- Server code logs errors only with `logError(context, error)` / `logWarn()` from `src/lib/log.ts`: the fixed context, the error code and name, and a message with emails, phone numbers, tokens (JWTs, `Bearer`, `token=`, `apikey`, `password=`, `code=`) and long secrets replaced, cut to 200 characters. Never pass an error object, `error.message`, a request, its body, form data, headers or a personal field to `console.*`.
- `src/lib/log.test.ts` scans every non-test file in `src/` and fails on a `console.*` call that does.
- The browser error boundary (`src/components/route-error.tsx`) logs only the error digest.
- Database functions do not put `sqlerrm` (which can quote a failing email) into `RAISE WARNING/NOTICE/LOG`; `applications_auto_approve()` was changed for this. Checked by `supabase/tests/security_hardening.test.sql`.
- Fixed in MEM-SEC: `listMembers`, dashboard KPIs, reports and the members export logged raw Postgres messages; the error boundary logged the whole error.

## Environment

| Variable | Use |
|---|---|
| `RATE_LIMIT_SECRET` | Server-only. Random string of 32+ characters (`openssl rand -hex 32`), the HMAC key for rate limit counters. Set it in every deployed environment; without it a built-in key is used (still hashed, but guessable). Never prefix it with `NEXT_PUBLIC_` |

## Known gaps (follow-ups)

- Content-Security-Policy allows inline scripts (see "Security headers").
- MEM-B03 (#78): `verify_member()` can be called directly with a fresh client key each time; the same applies to `hit_rate_limit()` for the counter, though the app's own check cannot be skipped.
