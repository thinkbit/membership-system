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
