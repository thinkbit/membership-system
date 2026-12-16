# MEM-01 Organizations & onboarding

- **Setup wizard (4 steps).** Step 1 is `/o/new` (name + URL name, validated with `src/lib/domain/organization.ts`, then `create_organization()` makes the caller the owner; a taken slug returns a field error and creates nothing; past 5 created orgs per user the form shows a limit message, and the cap counts orgs a user created (`organizations.created_by`), so giving ownership away does not free a slot). Steps 2 to 4 are `/o/[slug]/setup?step=2|3|4`: branding (logo + brand colour), membership year (`calendar`/`anniversary`) and grace days (0 to 365), and officer invites. Every step can be skipped and is editable later in Settings. Finishing lands on `/o/[slug]/dashboard`.
- **Settings** `/o/[slug]/settings` (owners and admins only; a treasurer or member is sent to `/forbidden`): name, logo, brand colour, membership year, grace days, current officers and invitations. Server actions (`src/app/(app)/o/[slug]/actions.ts`) re-check the role and validate with `src/lib/domain/organization-settings.ts`; RLS is the backstop. A colour must be `#RRGGBB` (empty clears it). Logos go to bucket `org-logos` at `<org_id>/<uuid>.<ext>` (2 MB, jpg/png/webp, checked by file signature); the old logo is deleted after the new one is saved. Changes are written to the audit log (`organization.*`).
- **Org header.** `src/app/(app)/o/[slug]/layout.tsx` shows the logo, name and brand colour (`OrgBanner`) above every org page, plus the org's own links.
- **Officer invites.** The invite form calls `invite_officer()`: one `officer_invite` outbox row (status `queued`, payload has role, org name and slug) per invitation; no email is sent. Only company addresses (`ALLOWED_EMAIL_DOMAIN`) can sign in, so other domains are rejected in the form. The invitee signs in with that email and `claim_my_invitations()` grants the role, so the org appears in their switcher.
- **Public landing page** `/o/[slug]` (no sign-in, listed in `src/lib/routes.ts`): org name, logo, brand colour and a join link to `/apply/[slug]`, read through the `public_organizations` view. No members, officers or finance data. Signed-in members and officers of that org see an "Open dashboard" button (so owners can preview their page). A malformed or unknown slug is a 404; deeper paths (`/o/[slug]/...`) and `/o/new` still require sign-in.
- `src/lib/orgs.ts` loads orgs through RLS; a malformed slug, a missing org and an org you do not belong to all render the same 404. The header org switcher lists the orgs you belong to (officer or claimed member).
- Loading and error states: `loading.tsx` / `error.tsx` for `/o/new`, `/o/[slug]/...` and the public landing page; empty states for "no pending invitations".

## Tables and functions (MEM-01-2)

| Table | Purpose |
|---|---|
| `org_invites` | Officer invitations (`email`, `role`, `accepted_at`). One pending invite per org + email. Written only by `invite_officer()` / `claim_my_invitations()`; owners and admins of the org read them |

| Function | What it does |
|---|---|
| `invite_officer(org, invitee_email, invitee_role)` | Owner/admin invites an officer (`admin`/`treasurer`; only an owner may invite an owner). Stores the invite and queues exactly one `outbox` row (template `officer_invite`) in one transaction. Errors: `42501` not allowed, `22023` bad email/role, `MI001` already an officer |
| `claim_my_invitations()` | Turns the caller's pending invitations (matched on their confirmed email) into `org_roles` rows. Called by `getMyOrganizations()` on every signed-in page load, so signing in with the invited email is enough |

## SQL tests

- `org_onboarding.test.sql`: org creation, slug rejection and isolation between orgs.
- `org_creation_limit.test.sql`: the cap of 5 organizations per user (MEM-B01).
- `org_invites.test.sql`: officer invites (one queued outbox row, who may invite, claiming with the invited email, org isolation) and the settings/branding update rules.
- `org_onboarding_security.test.sql` (MEM-01-3): who can read and change an organization row. An Org A owner cannot read, update or delete Org B; an Org A member cannot change Org A settings or name; a treasurer cannot update the org, add officers or invite; a platform admin reads every org but updates or deletes none; a signed-out visitor cannot read `organizations` and `public_organizations` exposes only id, slug, name, logo, colour, directory flag and membership year. Also: `settings.plan` is locked for owners, bad grace days / year / name are rejected, and the three fixes below.

## Security check (MEM-01-3)

- **Server actions.** `createOrganization` (`src/app/(app)/o/actions.ts`) needs a signed-in user (signed out: `/login`, nothing created). `saveBranding`, `saveMembershipYear`, `inviteOfficer` and `saveDirectorySetting` load the org on the server and answer HTTP 403 (`forbidden()`) to anyone who is not an owner or admin of it, before reading or writing anything. Every input is parsed with zod (`src/lib/domain/organization.ts`, `organization-settings.ts`); extra form fields (`plan`, `slug`, `logo_path`, `org_id`) are ignored, and the org id always comes from the server. Database errors become plain messages; the SQL text, constraint names and other orgs' names are never shown.
- **Logo upload.** The server checks the size (2 MB or smaller) and the real file type from its first bytes (PNG, JPG or WebP; SVG, GIF, PDF and renamed files are rejected with "Upload a JPG, PNG or WebP image."). The bucket repeats both limits.
- **Fixes** (migration `20261215154152_org_onboarding_security.sql`):
  - Reserved URL names (`new`, `admin`, `login`, ...) are rejected by the database too, not only by the form, so a crafted `create_organization()` call cannot take `/o/new`. The list must match `RESERVED_SLUGS` (a unit test compares them).
  - The URL name cannot be changed through the API (it already could not be changed in Settings): links, cards and verify URLs keep working.
  - `logo_path` must be a file in the org's own folder (`<org_id>/<file>`), and `saveBranding` only deletes a replaced logo from that folder, so another org's logo can never be deleted.
- **Tests.** Unit: `src/lib/domain/organization*.test.ts` (slug rules, reserved slugs, settings validation), `src/app/(app)/o/actions.test.ts` and `src/app/(app)/o/[slug]/actions.test.ts` (crafted requests, file types, error text), `src/app/(app)/o/[slug]/officer-access.test.ts` (403 per role). End-to-end: `e2e/org-onboarding.spec.ts` signs in, creates an org through all four wizard steps and lands on `/o/[slug]/dashboard`.

## Polish (MEM-01-4)

- **Wording.** The slug is called the **web address** everywhere (label, hint, errors): "This web address is already taken. Choose another one.", "This web address is reserved. Choose another one.", "Use lowercase letters only in the web address." The hint says it cannot be changed later.
- **Org switcher.** Not modal (`modal={false}`): a modal Radix menu set `aria-hidden` on the page while its links stayed focusable (axe `aria-hidden-focus`, serious). The current org is marked "(current organization)" as text for screen readers instead of an `aria-label` on the check icon; with no current org the button reads "Switch organization: Organizations".
- **Branding form.** The header preview had an `aria-label` on a plain `div` (axe `aria-prohibited-attr`, serious); it now has a visible "Header preview" caption.
- **Accessibility spec** `e2e/org-onboarding-a11y.spec.ts` (needs the local stack, like the other e2e specs): at 375 px and 1440 px it completes the wizard by keyboard only (Tab, arrow keys, Enter) and checks the focus ring on each control it reaches; runs axe on every wizard step and its error state, the taken-address error, the settings page and its errors, the open switcher and the public landing page; checks that no page scrolls sideways and no button is cut off; checks that every field has a visible label; and opens, changes and closes the switcher by keyboard.
