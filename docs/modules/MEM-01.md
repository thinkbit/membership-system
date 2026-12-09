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
