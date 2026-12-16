# MEM-04 Join & applications

## Join page (MEM-04-1)

- **`/o/[slug]/join`** (public, no sign-in): a visitor picks one of the org's **active** levels (dues shown in ₱ with `formatLevelDues()`), fills in full name, email and the org's custom fields, accepts the privacy notice and submits. A confirmation screen follows. An unknown or malformed slug shows the not-found page; an org with no active level shows an empty state. `?level=<id>` preselects a level; the "Apply" buttons on `/apply/[slug]` link here. `loading.tsx` and `error.tsx` cover the other states.
- The route is public through `PUBLIC_ROUTE_PATTERNS` in `src/lib/routes.ts` (exactly `/o/<slug>/join`; every other `/o/...` page still needs sign-in). It lives in the `(public)` route group, so the signed-in org layout does not wrap it.
- **Validation** (`src/lib/domain/application.ts`, zod, run on the server in `submitApplication()`): name required (trimmed, max 200), valid email (trimmed, lowercased, max 254), a level that is one of the org's active levels, the privacy checkbox, and custom field answers (required fields, text max 500, choice must be a listed option, date `YYYY-MM-DD`). Any error returns field messages and nothing is saved. The org and its active levels always come from the slug, never from the request, so an archived level or another org's level is refused even in an edited request; RLS checks the same again.
- **Custom fields:** `text`, `choice` and `date` fields are shown (data access: `getJoinFormFields()` in `src/lib/applications.ts`); answers go to `applications.answers` keyed by field id. `file` fields are collected since MEM-04-5 (see below).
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

## Custom fields builder and file answers (MEM-04-5)

**Builder** `/o/[slug]/fields` (org header link "Join form"; owners and admins only, everyone else gets 403 from the pages and the actions):
- A table of the org's fields in join form order: label, Required/Optional, type, what the answer looks like (choice options, file limits). Move up/down buttons reorder (`set_custom_field_order()`, one statement). The pencil opens `/o/[slug]/fields/[fieldId]/edit`; "Add field" opens `/o/[slug]/fields/new`. Empty state, `loading.tsx`, `error.tsx`.
- Form (`field-form.tsx`): label, type (text, choice, date, file), options (shown for choice only, one per line) and a Required checkbox. A failed save shows a summary (`role="alert"`) and moves focus to the first invalid field. Delete is on the edit page, behind a confirmation dialog; answers already given stay with past applications and members.
- Rules (`src/lib/domain/custom-field.ts`, zod, checked again by the database): label 1–100 characters (spaces collapsed), unique in the org in any case, **not a government ID**; a choice field needs 1–50 distinct options of at most 100 characters (other types keep none); at most 30 fields and 2 file fields per org; a file field keeps its type and other fields cannot become file fields (so stored files stay with their field); a field never moves to another org.
- Server actions `saveCustomField()`, `deleteCustomField()`, `moveCustomField()` (`fields/actions.ts`) resolve the org from the slug, check the owner/admin role, validate every argument, map the database's refusals (CF001–CF004, 23505, 23514) to field messages, write an audit row (`custom_field.create|update|delete|reorder`) and revalidate the builder, join page and queue.

**Government ID blocklist** (`isGovernmentIdLabel()`, mirrored by `membership.is_government_id_label()`):
- The label is normalized first (`labelMatchKey()` / `custom_field_label_key()`): accents removed, lower case, apostrophes dropped ("Driver's" → "drivers", "Gov't" → "govt"), every other run of punctuation or spaces turned into one space, and spelled-out letters joined ("T.I.N." → "tin", "S S S" → "sss"). Then it is matched on whole words, so "Martin", "meeting" or "Latin honors" are not blocked.
- Blocked: TIN, SSS, SSN, GSIS, UMID / Unified Multi-Purpose ID, HDMF / Pag-IBIG, PhilHealth, PhilSys / PhilID / ePhilID / National ID / Philippine Identification, passport / pasaporte, driver's / driving license / LTO / lisensya, PRC, postal ID, voter's ID / certificate / COMELEC, senior citizen ID / OSCA, PWD ID, NBI and police clearance, social security, tax ID / taxpayer identification, "government(-issued) ID" and "valid ID". A few long words are also matched with spaces removed ("Pass port", "Phil Health").
- Message: "Government IDs are not collected. Fields such as TIN, SSS, … are blocked to protect applicants' privacy. Ask for something else."
- Rows saved before this stage are not re-checked by the database (only a rename is), but `toJoinFormField()` never shows such a field on the join page and the builder marks it "Hidden from join page".
- Keep the TypeScript patterns and the SQL function in step: both test files use the same sample labels.

**File answers on the join page**:
- A file field is a file input (`accept` = jpg/png/webp/pdf, hint "JPG, PNG, WebP or PDF, up to 5 MB. Only the organization's owners and admins can open it."). After a failed submit the browser drops chosen files, so the hint asks for the file again.
- `submitApplication()` reads only files for this org's file fields, refuses anything over 5 MB without reading it, and takes the type from the first bytes (`sniffCustomFieldFileType()`), never from the name or the browser's type. Nothing is saved if a file is refused.
- The server makes the application id (`randomUUID()`), stores each file's path `<org_id>/applications/<application_id>/<field_id>.<ext>` as that field's answer in the same insert, then uploads the bytes to the private bucket `custom-field-files` (`upsert: false`). No user-supplied file name is used. If an upload fails after the insert, the confirmation names the file that did not arrive.
- No service-role key is needed: Storage RLS lets a visitor upload exactly the paths their own application declares, for 15 minutes after submitting, and never overwrite or delete them.
- Approval copies the answers (paths included) to `members.custom` as before.
- `next.config.ts`: the server action body limit is now 11 MB (two 5 MB files plus the form) and `proxyClientMaxBodySize` matches it, so the proxy does not cut such a request short.
- `PRIVACY_NOTICE_VERSION` is now `2026-12-v3`: the notice says uploaded files are opened only by owners and admins, and that the org does not ask for government ID numbers.

**Review queue**: a file answer shows "Download PDF document" (or JPG/PNG/WebP image) instead of the path. The link goes to the route `/o/[slug]/applications/[applicationId]/files/[fieldId]`, which checks the caller is an owner or admin of the org (403 otherwise), checks the application's own answer is that application's path for that field (404 otherwise, so a crafted URL cannot reach another file), and redirects (303, `no-store`) to a 60-second signed download link. Platform admins see "PDF document attached (only owners and admins can open it)".

### Database

Migration `20261210174912_custom_fields_builder.sql` (no new tables):

| Object | Use |
|---|---|
| `custom_field_label_key(label)`, `is_government_id_label(label)` | The blocklist in SQL (immutable). |
| trigger `custom_fields_validate` | CF001 government ID label (insert or rename), CF002 bad choice options or options on a non-choice field, CF003 a third file field (advisory lock per org), CF004 type change to or from file, 42501 moving a field to another org. |
| `set_custom_field_order(org, field_ids)` | Owner/admin: rewrites `sort_order`; `field_ids` must list every field of the org once (22023 otherwise). |
| trigger `applications_validate_file_answers` | Public submissions (`anon`/`authenticated`): `created_at` is always `now()` (it is the start of the upload window and the abuse limits count from it, so it can no longer be back-dated), and a file field's answer must be `<org_id>/applications/<id>/<field_id>.(jpg|png|webp|pdf)` (AP006). |
| `can_upload_application_file(name)` | Storage RLS helper (SECURITY DEFINER): true when the object name is a file answer of an application created in the last 15 minutes. |
| policy `custom_field_files_insert_application` | anon/authenticated insert into `custom-field-files` for 3-folder paths `<org>/applications/<app>/…` through the helper. No update/delete policy. |
| policy `custom_field_files_select_application_managers` | Read applicant files: owners and admins of the org only. Not treasurers or members (the existing 2-folder member-file policies do not match these paths), and deliberately not platform admins, who see every other table read-only: these are applicants' documents. |

Uploaded files are not deleted when a field, application or org is deleted (no client may delete them); retention is left to a later task.

### SQL tests

- `supabase/tests/custom_fields_builder.test.sql` (57 checks): the blocklist on the same sample labels as the Vitest file (mixed case, extra spaces, punctuation) and labels that must pass; the label key; owner adds text, choice, date and file fields; TIN, SSS number, Passport no. and PhilHealth ID refused on insert and rename; choice without options, duplicate, blank, non-text or more than 50 options refused; options on a text field refused; third file field refused; file type locked; treasurer cannot add or reorder; another org's admin cannot delete; reorder and its 22023 checks; a field cannot change org; file answers must be the application's own path (another application's, another extension, a member path, a non-text value all AP006); a back-dated `created_at` is replaced; a visitor uploads the declared file once, cannot replace or delete it, cannot upload any other path, another org's path, a member folder or another bucket, nor after 15 minutes; only the org owner reads applicant files (visitor, treasurer, member, other org's admin and platform admin cannot; the treasurer still reads member files).

### Tests

- `custom-field.test.ts`: blocklist (the four task examples; mixed case; extra spaces and tabs; punctuation such as `T.I.N.`, `T-I-N`, `TIN#`, `(TIN)`, `S.S.S. No.`, `Phil-Health ID`, `PhilHealth_ID`, `Pag-IBIG`; other IDs; spaced-out spellings) and labels that must pass; builder validation; file type sniffing; storage path build/parse.
- `application.test.ts`: file fields on the join form, required files, 5 MB limit, refused types, files for unknown fields ignored, government ID fields never shown; `readFiles()`.
- `join/actions.test.ts`: path stored as the answer and upload after the insert, type from bytes not name, no client file name in the path, HTML/GIF/oversize refused with nothing saved, exactly 5 MB accepted, re-choose hint after errors, upload failure named on the confirmation, no upload when the insert fails. `join-form.test.tsx`: file inputs, hint, privacy notice text.
- `fields/actions.test.ts` (40 tests): 403 for treasurer, member, platform admin and outsiders on every action; create/edit/delete/reorder for owners and admins; blocked labels; choice without options; duplicate labels; 30-field and 2-file-field limits; file type lock; database error mapping. `field-form.test.tsx`: labelled controls, options only for choice, locked types, 44 px controls.
- `applications/[applicationId]/files/[fieldId]/route.test.ts`: signed link for owners and admins only, 403 otherwise, 404 for another org's application, a path that is not the application's own, a text answer, malformed ids or a missing file.

### Accessibility

axe-core 4.14 (run from a local script with the copy ESLint installs, not a project dependency) reports **no violations at any level** at 375 px and 1440 px, light and dark, on: the builder list (with a legacy blocked field), the add form, the add form with errors (blocked label, choice without options), the edit form of a file field, the delete dialog, the join page with text, choice, date and file fields, the join page with errors, the confirmation after uploading a file, and the review queue with a file answer.

