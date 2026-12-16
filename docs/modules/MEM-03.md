# MEM-03 Membership levels

- `/o/[slug]/levels` lists the org's levels; owners and admins create, edit, reorder (up/down) and archive them. Validation lives in `src/lib/domain/membership-level.ts`; data access in `src/lib/levels.ts`.
- **Member limit:** trigger `members_check_level_capacity` refuses to give a seat (`pending_payment`, `active`, `grace`, `suspended`) on a level whose `max_members` seats are all taken, raising SQLSTATE `ML001` with a message naming the limit (`The level "X" is full: it allows at most 2 members.`). `applied` members do not hold a seat yet, so the refusal happens at approval. Detect it with `isLevelFullError()`.
- **Archive, never delete:** `active = false` hides a level from the join page and level pickers (use `getSelectableLevels()`); members already on it keep it and can still renew. Putting a new member on an archived level raises `ML002` (`isLevelArchivedError()`). There is no delete policy.

- **Security (MEM-03-3):** every level action (create, edit, reorder, archive) runs `requireLevelManager()` first: signed-out callers go to `/login`; anyone who is not an owner or admin of that org gets HTTP 403 from `forbidden()` (enabled by `experimental.authInterrupts` in `next.config.ts`) and nothing is written. Every argument, including the ones bound with `.bind()`, is validated on the server; the org id always comes from the slug lookup, never from the request. Trigger `membership_levels_lock_identity` refuses any change of a level's `org_id` or `id`.

## Polish (MEM-03-4)

- **Plain words:** `LEVEL_PERIOD_LABELS` are "Every year", "Every month", "Once (lifetime)"; `LEVEL_APPROVAL_LABELS` are "Applicants join right away" and "An officer reviews each application" (the join form already used that sentence). The form's groups are "How often members pay" and "How applications are approved", each option with a one-line hint. The labels are shared by the level list, the level form, the platform admin overview and the public `/apply/<slug>` badge.
- **Dues:** ₱ prefix, `inputMode="decimal"`, accepts `1,500.50`; on blur a valid amount is rewritten as it is saved (`1500.5` → `1,500.50`). Amounts on the list use `Amount` (`formatPhp`, 2 decimals). `formatLevelDues(0, …)` is now `₱0.00 (free)` instead of `Free`, so dues always show 2 decimals.
- **List at 375 px:** below `md` the levels are a `<ul>` of cards (name, badges, dues, period · approval, members, description, move buttons and an "Edit" button), from `md` up the table (UI.md "Lists"). No sideways page scrolling.
- **Keyboard reorder:** `move-level-buttons.tsx` renders "Move <level> up / down" buttons (44 px on phones). `moveLevel` now redirects to `?saved=moved&level=<id>&dir=<up|down>`; the list says "Order saved: Gold is now 1 of 3. …" and puts focus back on the moved level's button (the other one if it reached the top or bottom). There is no drag and drop.
- **Touch targets:** the radio cards are at least 44 px high.
- **e2e:** `e2e/membership-levels-a11y.spec.ts` runs axe (WCAG 2.2 AA + best practice, fails on serious or critical) on the list, the list after a keyboard move, the create form (empty and with errors), the edit form and the archive confirmation, at 375 px and 1440 px, and checks the dues format, the plain-word options, no sideways scroll and keyboard focus after a move. `e2e/helpers.ts` `fillLevelForm()` maps the old option names ("Yearly", "Officer review", …) used by other specs to the new labels.

### End-to-end tests (Playwright)

`e2e/` holds browser tests of the main flows against the **local** stack only: run `npm run db:start`, set up `.env.local` (above), then `npm run test:e2e` (it starts `npm run dev` if it is not already running). Tests sign in with a fresh `@example.com` user through `/login` and read the code from the local Mailpit. If Playwright's own browser is not installed, run `npx playwright install chromium` once, or point `E2E_CHROMIUM_PATH` at a Chromium binary. Never run them against a shared or production project.

## SQL tests

- `membership_levels.test.sql`: who may read and write membership levels (owner/admin write; treasurer and member read only; anon sees active levels only).
- `membership_levels_complete.test.sql`: the member limit, archiving, level order and the DB field rules.
- `membership_levels_security.test.sql`: MEM-03-3 access checks: anon sees active levels only; an Org A admin, a treasurer, a member and a platform admin cannot write levels; a level can never move to another org.

## Stretch (MEM-03-5): pro-rated first-year dues

The first invoice a member gets when their application is approved (manually or by an auto-approve level):

| Org membership year | Level period | First invoice amount | Period |
|---|---|---|---|
| Calendar | Yearly | dues × (13 − join month) ÷ 12, rounded to the nearest centavo (halves up) | join date → 31 December |
| Anniversary | Yearly | full dues | join date → join date + 1 year − 1 day |
| Either | Monthly | full dues | join date → + 1 month − 1 day |
| Either | Lifetime | full dues | join date → no end |

- The join month counts as a whole month: July → 6 of 12 months (₱1,200.00 → ₱600.00); 1 January → 12 (full dues); 31 December → 1; 29 February → 11. A level whose pro-rated amount equals its dues (e.g. ₱0.00) is not shown as pro-rated.
- Anniversary year, join on 29 February: + 1 year clamps to 28 February (as in Postgres and the renewals job), so the first period ends on 27 February and the renewal starts on 28 February.
- Rounding is integer maths, `floor((dues × months + 6) / 12)`, identical in TypeScript and SQL (dues × 12 is computed as `bigint`, so the ₱10,000,000.00 maximum does not overflow).
- **Code:** `src/lib/domain/first-year-dues.ts` (`firstYearDues()`, `prorateCentavos()`, `firstInvoiceNote()`, `firstInvoiceAmountLabel()`), tests in `first-year-dues.test.ts` and `src/app/(public)/o/[slug]/join/join-form.first-year-dues.test.tsx`.
- **Database:** migration `20261214051528_prorated_first_year_dues.sql` adds `membership.first_year_dues_centavos(dues, level_period, membership_year, join_date)` (immutable; `authenticated` may call it, `anon` may not), replaces `membership.decide_application()` so the first invoice and the `application.approved` email use it, and appends `membership_year` to the public view `public_organizations` (an org setting, not personal data). No new tables.
- **Screens:** the join page `/o/<slug>/join` shows "First invoice: ₱600.00 for 6 of 12 months, to 31 December 2026 (full yearly dues ₱1,200.00)" inside the level's radio label (plus ", if approved this month" for review levels). The review queue `/o/<slug>/applications` shows "First invoice if approved today" on each waiting application and repeats the amount in the Approve dialog.
- **Accessibility:** the join-page line is part of the radio's label, so screen readers read it with the level; it uses theme tokens only. `e2e/prorated-first-year-dues.spec.ts` runs axe (no serious or critical issues) on the join page, the review queue and the Approve dialog at 375 px and 1440 px.
- **Other specs:** e2e flows that expect the full yearly dues on the first invoice (`join-and-review`, `dues-payments`, `dues-payments-stretch`) switch their fresh org to the anniversary year with `setAnniversaryYear()` (`e2e/helpers.ts`). SQL tests `applications_approval` and `applications_review` now expect the pro-rated amount for calendar-year orgs.

### SQL tests

- `prorated_first_year_dues.test.sql`: the maths for 1 January, 1 July, 31 December and 29 February in both settings, monthly and lifetime levels, rounding (matches `round()` for every month over a spread of amounts), no overflow, bad input refused; approving in a calendar-year org bills the pro-rated amount (invoice and email) and in an anniversary-year org the full dues; anon reads `membership_year` from the public view but cannot call the function.
