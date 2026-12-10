# MEM-04 Join & applications

## Join page (MEM-04-1)

- **`/o/[slug]/join`** (public, no sign-in): a visitor picks one of the org's **active** levels (dues shown in ₱ with `formatLevelDues()`), fills in full name, email and the org's custom fields, accepts the privacy notice and submits. A confirmation screen follows. An unknown or malformed slug shows the not-found page; an org with no active level shows an empty state. `?level=<id>` preselects a level; the "Apply" buttons on `/apply/[slug]` link here. `loading.tsx` and `error.tsx` cover the other states.
- The route is public through `PUBLIC_ROUTE_PATTERNS` in `src/lib/routes.ts` (exactly `/o/<slug>/join`; every other `/o/...` page still needs sign-in). It lives in the `(public)` route group, so the signed-in org layout does not wrap it.
- **Validation** (`src/lib/domain/application.ts`, zod, run on the server in `submitApplication()`): name required (trimmed, max 200), valid email (trimmed, lowercased, max 254), a level that is one of the org's active levels, the privacy checkbox, and custom field answers (required fields, text max 500, choice must be a listed option, date `YYYY-MM-DD`). Any error returns field messages and nothing is saved. The org and its active levels always come from the slug, never from the request, so an archived level or another org's level is refused even in an edited request; RLS checks the same again.
- **Custom fields:** `text`, `choice` and `date` fields are shown (data access: `getJoinFormFields()` in `src/lib/applications.ts`); answers go to `applications.answers` keyed by field id. `file` fields are not collected yet (they need a service-role upload).
- **Consent:** the row stores `privacy_notice_version` (`PRIVACY_NOTICE_VERSION`; bump it whenever the notice text in `join-form.tsx` changes) and `consent_at`, which the database sets to `now()`.
- A saved application has status `submitted`. Review, approval, auto-approve levels and outcome emails are MEM-04-2.

## Database

Migration `20261209094153_applications_consent.sql` (no new tables):

- `applications.consent_at timestamptz` and `applications.privacy_notice_version text` (both set or both null; version 1 to 50 characters).
- Trigger `applications_record_consent`: on insert replaces any non-null `consent_at` with `now()` (no back-dating); on update refuses any change to either column (SQLSTATE 42501), for every caller.
- Policy `applications_insert_public` (anon and signed-in visitors) now also requires both consent columns. Rows from before the migration (seed data) have neither.

## SQL tests

- `applications_join.test.sql`: anon can apply for an active level with consent (stamped with the DB time); without consent, for an archived or another org's level, as approved or with notes the insert is refused; anon cannot read applications; nobody can change a recorded consent.

## Review queue and auto-approve (MEM-04-2)

- **`/o/[slug]/applications`**: owners and admins see applications by status (Waiting for review, oldest first / Approved / Rejected, with counts) and approve or reject each one with a note. The note is optional to approve and **required to reject**; a rejection email includes it. Treasurers and members get 403 (`forbidden()`), platform admins see the queue read-only. Empty state per status, `loading.tsx`, `error.tsx`, a load-error message, and each card shows the error of a failed decision (level full, email already a member, already decided). After a decision the queue reloads with a confirmation (`?decided=<application id>`, built from the saved rows: member and invoice numbers). The org header links to it for owners, admins and platform admins.
- **`/admin/applications`** (platform admin, read-only): applications waiting in each org, linking to that org's queue.
- Server action `reviewApplication()` checks the session and the owner/admin role (403 otherwise), validates the id, decision and note with zod (`src/lib/domain/application-review.ts`), checks the application belongs to the slug's org and is still submitted, then calls `rpc("review_application")`. Errors are mapped to readable messages by `reviewErrorMessage()`.
- **Approve** (one transaction in the database): member row (status `applied → pending_payment`, reason "Application approved", `member_no` = org name initials + the org's `member_no` counter, e.g. `SAA-00042`; `custom` = the answers; consent copied), an **open first invoice** for the level's dues (`INV-00042`, `period_start` = today in Manila, `period_end` +1 month / +1 year − 1 day, 31 December for calendar-year orgs, none for lifetime; due in 14 days; free levels get a ₱0.00 invoice), application `approved` with reviewer, note and time, one queued outbox email `application.approved` (payload: org, applicant, level, member and invoice numbers, amount, due date), one audit row `application.approve`.
- **Reject**: application `rejected` with reviewer, note and time; no member is created (a member row older data already linked moves `applied → rejected`); one queued outbox email `application.rejected` (payload includes the note as `reason`); one audit row `application.reject`.
- **Auto-approve levels**: trigger `applications_auto_approve` approves a new public application at once (anon or signed-in visitor; audit `application.auto_approve` with no actor). If that fails (level full, email already a member, ...) the application stays submitted in the queue, the reason is saved in `applications.auto_approve_error` and its card shows "Automatic approval failed: …".
- **Abuse protection** (trigger `applications_before_insert`, public submissions only; seed data, the service role and the org's owners/admins are exempt): at most **3 applications per email address per org in 24 hours** (any letter case, SQLSTATE `AP004`) and **30 per org in 10 minutes** (`AP005`). The join page shows a "try again later" message for each (`submitErrorMessage()`) and keeps what was typed. The limits are not configurable yet. The join page confirmation says whether the level is usually approved right away (MEM-04-3: it no longer promises it, since auto-approve can fall back to the queue).

### Database

Migration `20261209121939_application_review.sql` (no new tables):

| Function | Use |
|---|---|
| `review_application(application, decision, notes)` | Owner/admin of the application's org: `approve` or `reject`. Returns `{status, member_id, member_no, invoice_id, invoice_no}`. Errors: 42501 not allowed, 22023 bad decision, AP001 already decided, AP002 note required to reject, AP003 note over 1000 characters, ML001/ML002 level full/archived, 23505 email already a member |
| `decide_application(...)` | Internal (no client access): the transaction above, shared by the queue and auto-approve |
| `allocate_number(org, counter)` | Internal: the counter upsert. `next_number()` keeps its officer check and now calls it, so numbers still come from one counter per org |
| `member_no_prefix(org_name)` | Initials of the org name, up to 5 letters (`M` if none) |
| `applications_before_insert()` | Trigger: clears `auto_approve_error` on insert (only the database writes it) and applies the abuse limits above |

New column `applications.auto_approve_error text` (max 500 characters). New indexes `applications_org_email_created_idx (org_id, lower(applicant_email), created_at desc)` and `applications_org_created_idx (org_id, created_at desc)` for the limit counts.

`next_number()` is re-created with the same signature, grants (authenticated and service role; not anon) and caller check; only its counter upsert moved into `allocate_number()`. `applications_review.test.sql` checks it still refuses anon and unknown counters and returns the next value of the same counter.

Seed applications (which already point at a member) are not auto-approved: the trigger only handles rows with `member_id` null, which every public submission has.

### SQL tests

- `applications_review.test.sql`: only owners/admins of the org can decide (treasurer, member, other org's admin, anon refused; internal functions not callable); approval creates the pending_payment member with the org's next number, the open first invoice, one queued email and an audit row; rejection needs a note, saves it, creates no member, queues one email; Org A numbers continue unaffected by Org B; auto-approve for anon and signed-in visitors; fallback to the queue when auto-approve fails; a full level refuses approval without using up a number; the auto-approve failure reason is recorded and cannot be set by anon; the per-email and per-org abuse limits (officers exempt); `next_number()` grants and checks unchanged.
- `applications_join.test.sql` now applies for the review level Associate, since Regular auto-approves.

## Tests and security review (MEM-04-3)

### Fixes

- **Parallel joins on an auto-approve level deadlocked.** `members_check_level_capacity()` locked the level row `FOR UPDATE`, which conflicts with the `FOR KEY SHARE` lock that the application's foreign key check already holds in every other join running at that moment. Two visitors joining the same auto level at the same time waited on each other (40P01) and all but one fell back to the review queue with "Automatic approval failed (error 40P01)". Migration `20261210051419_level_capacity_lock.sql` re-creates the function with `FOR NO KEY UPDATE`: capacity checks (and level edits) still run one at a time per level, so "level is full" stays exact, but foreign key checks no longer block them. No new tables, functions or grants.
- **The join confirmation no longer promises an approval.** On an auto-approve level it said "This level is approved right away", which is false when the email already belongs to a member or the level is full (the application waits in the queue). It now says most applications are approved right away and that the email brings the member number and invoice, or the decision. The text is the same for every email, so it reveals nothing about existing members.

### Security review (this module's code)

| Entry point | Authorization | Input validation | Errors |
|---|---|---|---|
| `submitApplication` (public join) | None needed (public). The org and its active levels come from the slug, never the request; RLS `applications_insert_public` checks again | zod: name 1–200 after trimming, email ≤ 254 and valid, level must be one of the org's active levels, consent must be a checked box, answers only for this org's fields (type, options, length) | Field messages, AP004/AP005 limit messages, otherwise a generic retry; only the error code is logged; no read back (`insert` without `select`) |
| `reviewApplication` (queue) | `requireUser()`, then owner/admin of the slug's org or HTTP 403 (treasurer, member, platform admin); the application must belong to the org; `review_application()` checks the role again | uuid id, `approve`/`reject`, note ≤ 1000 (required to reject) | Readable messages for known codes; unknown database messages are replaced with a generic one |
| `/o/[slug]/applications` page | `forbidden()` unless owner, admin or platform admin (read-only, no buttons) | `?status=` and `?decided=` (uuid) parsed with zod | `error.tsx` without details |
| `/admin/applications` page | `admin/layout.tsx` requires the platform admin role | none | counts only |

Joining with an email that already belongs to a member saves the application exactly like a new email: the action does no lookup, the visitor sees the same confirmation, no email is queued, and the officer queue shows the reason on the card.

### Tests

- `supabase/tests/applications_approval.test.sql`: what an approval creates (member fields, lowercased email, linked account; first invoice for monthly, yearly anniversary, yearly calendar, lifetime and free levels) and the auto-approve path (no reviewer, audit `application.auto_approve`, one email); a signed-out visitor can submit but cannot read any application back, even with `INSERT ... RETURNING`, nor members, invoices or the outbox; an Org A admin sees only Org A applications, a treasurer none, a platform admin all but cannot approve, reject, update or delete; an existing member's email is saved like any other with no second member and no email.
- `supabase/tests/applications_concurrency.test.sql`: real parallel sessions with `dblink` (the main session holds a row lock until all calls are waiting, then releases it): 10 approvals at once give 10 different, consecutive member numbers and 10 invoice numbers; one application approved twice at once gives one member, one invoice, one email and AP001 for the loser; 10 parallel joins on an auto level are all approved (this failed before the fix); 5 parallel joins for 3 seats give exactly 3 members. This file commits its fixtures (other sessions cannot see uncommitted rows); `run.sh` gives every file a fresh database. It needs the `dblink` extension (in Postgres contrib and in Supabase) and a local socket login for the same superuser.
- Vitest: join validation (overlong name and email, malformed emails, unknown or empty level, consent, a file instead of text, no form data), the same confirmation for an existing member's email on review and auto levels, a duplicate-key error hidden behind the generic message, a second approval from another tab (AP001, one database call, one redirect), and the confirmation text (`join-form.test.tsx`).
- Playwright `e2e/join-and-review.spec.ts` (375 px, local stack only): a visitor submits the join form, the owner (with 2FA set up from the shown setup key) approves it, and finds the member in the members list and the open invoice and queued `application.approved` email through the REST API as the owner (the invoices and outbox pages are not built yet). New helpers in `e2e/helpers.ts`: `totpCode()`, `completeOfficerMfa()`, `selectAsUser()`.

## UX and accessibility polish (MEM-04-4)

Checked at 375 px and 1440 px, in light and dark mode. axe-core 4.14 reports **no violations at any level** on the join page, the join page with errors, the confirmation, the review queue, the queue with a decision error, and both confirmation dialogs.

axe was run with the copy of `axe-core` that ESLint already installs (`eslint-plugin-jsx-a11y`). It is MPL-2.0, which is not on the allowed licence list, so it is **not** a project dependency and no axe test is committed. To repeat the check, use the axe DevTools browser extension or inject `node_modules/axe-core/axe.min.js` with Playwright from a local script.

**Join page** (`join-form.tsx`)
- One column on phones (the level cards go two-up from `sm`). Text inputs, the select, the date field and Submit are 44 px tall; radios and the checkbox are 20 px, inside full-width tappable labels.
- A failed submit shows a summary (`role="alert"`, "Fix the N fields marked below…", from `joinFormErrorSummary()`). Each error sits right under its field and is linked with `aria-describedby`, and focus moves to the first invalid field in screen order (`joinFormErrorTargets()`; for the level, the chosen or first radio). Field errors no longer use `role="alert"` each, so a screen reader announces the summary once and reads each error when its field gets focus.
- The privacy notice is a labelled section (`h2`) shown in full above the checkbox. The checkbox now says what the applicant agrees to: "agree that <org> may use my name, email address, chosen level and answers to review my application and manage my membership". `PRIVACY_NOTICE_VERSION` is now `2026-12-v2`.
- The confirmation heading gets focus when it replaces the form.

**Review queue** (`review-form.tsx`, `page.tsx`)
- The buttons show "Approve" and "Reject", with the applicant's name in screen-reader-only text ("Approve Juana Prueba"), instead of an `aria-label` that hid the visible text (WCAG 2.5.3).
- Each button opens a confirmation dialog (`src/components/ui/alert-dialog.tsx`, shadcn new-york on the installed `radix-ui`):
  - Approve: "Approve <name>?" with what happens (member number, first invoice with the level's dues, welcome email).
  - Reject: "Reject <name>'s application?" quoting the note that will be emailed.
  - Only the dialog's button submits. Focus is trapped in the dialog; Escape or Cancel closes it and focus returns to the button that opened it.
- Reject with an empty note shows the error under the note and focuses it, without opening the dialog. The server still checks it.
- Status tabs and the review buttons are 44 px tall on phones. Error boxes use the new `FormAlert` (`src/components/form-alert.tsx`): foreground text with a red border and icon. The old red-on-pink text failed contrast.

**App shell** (seen on the queue): the organization switcher and user menu buttons had an `aria-label` that did not include their visible text (axe `label-content-name-mismatch`, serious). They now use screen-reader-only text instead.

**Tests**: `join-form.test.tsx` (44 px controls, one column, privacy notice before the checkbox, consent label, radio ids), `review-form.test.tsx` (visible labels, buttons do not submit on their own, 44 px), `application.test.ts` (error order and summary). `e2e/join-and-review.spec.ts` now confirms the approval in the dialog and finds the name and email fields by exact label.
