# MEM-01 Organizations & onboarding

- `/o/new` creates an org (name + URL name). The server validates with `src/lib/domain/organization.ts` (slug: 3-63 chars, lowercase letters, numbers, single hyphens, not a reserved word) and calls `create_organization()`, which makes the caller the owner. A taken slug returns a field error and creates nothing. Past 5 created orgs per user the form shows a limit message. The cap counts orgs a user created (`organizations.created_by`), so giving ownership away does not free a slot; deleting an org does.
- `/o/[slug]` is the org's space. `src/lib/orgs.ts` loads the org through RLS; a malformed slug, a missing org and an org you do not belong to all render the same 404.
- The header org switcher lists the orgs you belong to (officer or claimed member).

## SQL tests

- `org_onboarding.test.sql`: org creation, slug rejection and isolation between orgs.
- `org_creation_limit.test.sql`: the cap of 5 organizations per user (MEM-B01).
