# MEM-07 Renewals & reminders

## Core (MEM-07-1)

### The daily job

Every org, every day at **00:05 Asia/Manila** (pg_cron job `membership-renewals-daily`, `5 16 * * *` UTC), `membership.run_renewals()` runs for "today" in Manila and, for each org:

- **Who is due:** members with status `active`, on a level whose period is not `lifetime`, whose `expires_on` is today or up to **30 days** ahead (Manila calendar days). Archived, suspended, grace, lapsed, pending and applied members, lifetime levels and members already past their expiry date are skipped (grace and lapse are MEM-07-2).
- **Renewal invoice:** one `open` invoice per due member for the next period: `invoice_no` = `INV-` + the org's `invoice_no` counter from `next_number()` (5 digits, same format as first invoices), amount = the level's dues, `due_on` = the expiry date, `period_start` = expiry + 1 day, `period_end` = +1 month − 1 day (monthly), 31 December (calendar-year orgs) or +1 year − 1 day (anniversary orgs). If an invoice for that member and `period_start` already exists **in any status**, none is created: a voided or waived renewal is an officer's decision and is not re-issued.
- **Reminders:** one queued outbox email (`template = 'renewal.reminder'`, recipient = the member's email from the database) at **30 days, 7 days and 0 days** before expiry, while the renewal invoice is open. Payload: `org_name`, `member_name`, `member_no`, `level_name`, `expires_on`, `days_left`, `milestone`, `invoice_no`, `amount_centavos`, `due_on`. Each sent milestone is recorded in `renewal_reminders`, unique per member, expiry date and milestone. The milestone for a day is 30 for 30–8 days left, 7 for 7–1 days, 0 on the expiry date: a daily run sends exactly 30, 7 and 0, and after a missed day the milestone that was due is still sent once (an overtaken one never is). A paid or waived renewal stops the reminders.
- **Idempotent:** running again on the same day (or at the same time; each member row is locked while it is handled) creates no invoice, outbox row or number. A member whose expiry date later changes gets a fresh set of reminders for the new date.
- **Errors:** each member runs in its own sub-transaction. An error rolls back only that member, is recorded in the run (`failure_details`: member id and SQLSTATE only) and logged as a warning; the other members and orgs continue, and the next run retries the member.
- **Records:** one `renewal_runs` row per org per run (`schedule` or `manual`, counts, failures) and one `audit_log` row `renewals.run` for runs that created something, failed for someone, or were started by an officer.

Where pg_cron is not available (plain Postgres, as in `supabase/tests/run.sh`), the migration skips the schedule with a notice. On a Supabase project where it is not enabled, enable the **Cron** integration and run the `cron.schedule(...)` line from the migration, or call `select membership.run_renewals();` from any scheduler using the service role.

Rules in TypeScript (same decisions as the SQL; used by the screen and the unit tests): `src/lib/domain/renewals.ts` (`isDueForRenewal`, `reminderMilestone`, `renewalPeriodStart`/`renewalPeriodEnd`, `planRenewalRun`, `nextReminder`).

### Screen

- **`/o/[slug]/renewals`** (linked from the org header for officers and platform admins): members due in the next 30 days (as of today in Manila), by expiry date, each with member number, level, expiry date, days left, the renewal invoice (number, amount in ₱, status, or "Created on the next run"), which reminders were sent and the next one with its date. Below: the last 5 runs. Empty state, `loading.tsx`, `error.tsx` and a load-error message.
- **Run today's renewals now** (owners, admins and treasurers): server action `runRenewalsNow()` checks the session and role (403 otherwise; platform admins see the page read-only, members get 403), takes the org from the slug and sends nothing else, then calls `rpc("run_org_renewals")`, which checks the role again and always uses today in Manila. The result is announced ("2 renewal invoices created, 3 reminders queued", or "nothing new to do"); errors show a readable message without database details.

### Database

Migration `20261210121535_renewals_core.sql`:

| Table | Purpose | Access |
|---|---|---|
| `renewal_reminders` | One row per reminder: member, `expires_on`, `milestone` (30/7/0), `days_left`, `sent_on`, `invoice_id`, `outbox_id`. Unique `(org_id, member_id, expires_on, milestone)` | Officers of the org and platform admins read; nobody writes directly |
| `renewal_runs` | One row per org per run: `run_on`, `trigger` (`schedule`/`manual`), `run_by`, `invoices_created`, `reminders_queued`, `failures`, `failure_details` | Same |

| Function | Use |
|---|---|
| `run_renewals(run_on date default null)` | The daily job for every org; `run_on` defaults to today in Asia/Manila. Service role / pg_cron only (signed-in callers get 42501). Returns totals |
| `run_org_renewals(org)` | Owner/admin/treasurer of the org: today's job for that org now. Returns `{org_id, run_id, run_on, invoices_created, reminders_queued, failures}`. 42501 for anyone else |
| `process_org_renewals(org, run_on, trigger, actor)` | Internal (no client access): the job for one org on one day |
| `renewal_milestone(days_left)`, `renewal_period_end(period_start, level_period, membership_year)` | Pure rules, mirrored in `src/lib/domain/renewals.ts` |

Also: `outbox` gets a unique `(org_id, id)` key so `renewal_reminders` can reference it with a composite foreign key.

### Tests

- `supabase/tests/renewals_core.test.sql`: who is due (31 days out, lifetime, archived, suspended, grace and expired members get nothing), invoice numbers from the counter without gaps, invoice amounts and periods (yearly anniversary, monthly), one reminder per due member at its milestone with the payload, a second and third run on the same day create nothing and use no number, a daily run over a month sends exactly 30, 7 and 0 with one invoice, a voided or paid renewal is not re-issued and gets no reminder, 31 December gets its day-0 reminder on 31 December (not 30 December), `run_renewals()` defaults to today in Manila, a failing member is recorded and skipped while the others are processed and is picked up the next day, only the service role runs the all-org job, officers run only their own org, members/other orgs/anon are refused, and RLS on the new tables.
- Vitest: `src/lib/domain/renewals.test.ts` (who is due, milestones and their dates across month/year ends and leap years, renewal periods, the plan for one run, idempotency of a second run, a whole month of daily runs, missed days, voided/waived/paid renewals, Manila midnight on 31 December, next reminder, messages) and `src/app/(app)/o/[slug]/renewals/actions.test.ts` (roles, malformed slugs, signed out, no run date sent, error messages).

## Complete (MEM-07-2)

### Grace period and auto-lapse

The daily job (`process_org_renewals()`, same schedule and same `run_renewals()` / `run_org_renewals()` entry points) now starts with a grace / lapse step for each org, before the renewal invoices and reminders:

| Member | On Manila day `D` | Becomes | Reason in `member_status_history` |
|---|---|---|---|
| `active`, level not lifetime, `expires_on < D` | the day after expiry | `grace` | `Renewal not paid by the expiry date (YYYY-MM-DD)` |
| `grace`, `D > expires_on + grace_days` | the day after the last grace day | `lapsed` | `Grace period ended (N days after expiry on YYYY-MM-DD)` |

- **Grace days are per org:** `organizations.settings.grace_days` (0–365, default 30, edited in Settings → Membership year and grace period), read on every run. Changing one org from 30 to 15 lapses its members 15 days after expiry from the next run; other orgs keep their own value. With 0 the member lapses the day after expiry.
- A member found more than the grace days after expiry (e.g. after missed runs) goes `active → grace → lapsed` in one run: two history rows; the lifecycle trigger never sees `active → lapsed`.
- Lifetime levels, members without an expiry, and suspended, archived, lapsed, pending and applied members are never moved. A member whose expiry is today is still active.
- **Every change is in `member_status_history`** through the existing members trigger, with the reason above. `changed_by` is empty for the daily job and the officer for a manual run.
- **Idempotent:** each member row is locked and re-checked; a member already in grace or lapsed is never moved again, so a second run on the same day changes nothing (no history rows, no invoices). Errors roll back only that member and are recorded in `failure_details` with `step: "grace_lapse"`.
- **Counts:** `renewal_runs.moved_to_grace` and `renewal_runs.lapsed`; the run result, the `renewals.run` audit entry and `run_renewals()` totals include them (runs that moved someone are audited).

### Paying in grace, reinstatement after lapse

`apply_invoice_to_membership()` (used by `confirm_payment()` and `waive_invoice()`):

- A **grace** member whose renewal invoice is paid (or waived) becomes `active` with the renewal period's end as the new expiry; they never lapse. History reason: `Payment confirmed for invoice INV-… (renewed during grace period)`.
- A **lapsed** member whose renewal invoice is paid is **reinstated** as `active` with a new expiry. Reason: `… (reinstated after lapse)`.
- The renewal invoice is the one whose period starts the day after the member's expiry. When that period is already over (e.g. a monthly member who lapsed after a 30-day grace), the membership restarts **today** for one level period instead of leaving them lapsed. Any other old back-invoice keeps the MEM-06 rule (an old period extends the expiry but does not reactivate).
- The Payments screen's "what confirming will do" preview uses the same rule (`membershipAfterRenewalPayment()`).

Rules in TypeScript (same decisions as the SQL): `src/lib/domain/grace-lapse.ts` (`orgGraceDays`, `graceEndsOn`, `lapsesOn`, `graceDaysLeft`, `graceLapseChanges`, `planGraceLapse`, `membershipAfterRenewalPayment`, reason texts).

### Screen

`/o/[slug]/renewals` adds:

- The org's grace rule in the description (and a link to Settings for owners and admins).
- **In grace period:** grace members, soonest to lapse first, with member number, level, expiry date, last grace day, the day they lapse if still unpaid, grace days left and the renewal invoice. Empty state when no one is in grace.
- **Recent grace, lapse and reinstatement:** the last 10 such changes from `member_status_history` with the reason and time. Empty state when there are none.
- **Recent runs** show members moved to grace and lapsed; "Run today's renewals now" announces them ("2 members moved to grace, 1 member lapsed").
- Loading (`loading.tsx`), route error (`error.tsx`) and load-error notice cover the new sections too.

### Database

Migration `20261215031721_renewals_grace_lapse.sql`: `renewal_runs.moved_to_grace`, `renewal_runs.lapsed` (no new table; existing RLS: officers and platform admins read, nobody writes directly); pure functions `org_grace_days(settings)` and `grace_ends_on(expires_on, grace_days)`; new versions of `process_org_renewals()`, `run_renewals()` and `apply_invoice_to_membership()`.

### Tests

- `supabase/tests/renewals_grace_lapse.test.sql`: grace the day after expiry, lapse after the org's grace days (day 30 stays, day 31 lapses), far-overdue members through grace in one run, 0 grace days, lifetime/suspended/archived/lapsed/expiring-today untouched, reasons in the history, counts in `renewal_runs` and the audit log, a second run the same day changes nothing, 30 → 15 days in one org lapses its member while another org with 30 keeps theirs, a 26-day daily walk with two runs a day (exactly two history rows), paying in grace (active, never lapses afterwards), reinstatement after lapse (also when the renewal month is over), the officer recorded on a manual run, members refused.
- `supabase/tests/renewals_core.test.sql`: the "expires today" member is now inserted after the 2030 runs (a run for a later day now moves an expired member to grace).
- Vitest: `src/lib/domain/grace-lapse.test.ts`, plus run-summary cases in `renewals.test.ts` and `renewals/actions.test.ts`.

## Test (MEM-07-3)

### Job route for an external scheduler

`POST /api/jobs/renewals` (`src/app/api/jobs/renewals/route.ts`) runs `membership.run_renewals()` for every org, the same work as the pg_cron job, for a scheduler that cannot use pg_cron (e.g. a Netlify scheduled function or any cron service). Running both is harmless: the job is idempotent.

- **Secret:** callers send `Authorization: Bearer <RENEWALS_JOB_SECRET>` (server-only env variable, 32+ characters, in `.env.example` with a placeholder). The check compares SHA-256 digests in constant time. A missing, wrong or almost-right secret, another auth scheme, or a server without a (long enough) secret always gets **401 `{"error":"unauthorized"}`** with no other detail, and the database is never called.
- **Service role:** after the secret check the route calls `run_renewals()` with a service-role client (`src/lib/supabase/admin.ts`, `SUPABASE_SERVICE_ROLE_KEY`). Nothing else uses that client.
- **Input:** an empty body runs the job for today in Manila (decided by the database). `{"run_on": "YYYY-MM-DD"}` (fake dates for the end-to-end test) is accepted only outside production builds; in production, any body other than empty or `{}` is refused. Unknown fields, impossible dates, non-JSON and bodies over 1 KB get **400 `{"error":"invalid_request"}`**.
- **Output:** **200** with the totals only (`run_on`, `organizations`, `failed_organizations`, `invoices_created`, `reminders_queued`, `moved_to_grace`, `lapsed`, `failures`), never member data. A database error or a missing service role key gives **500 `{"error":"job_failed"}`**; the server log gets the SQLSTATE only. Failed members or orgs are logged as a warning (`… member(s) and … org(s) failed`); which members failed is in `renewal_runs.failure_details` (member id + SQLSTATE), and the next run retries them.
- `/api/jobs` is in `PUBLIC_ROUTES` so the proxy does not redirect scheduler calls to `/login`; the route's own secret check is the protection. Responses are `Cache-Control: no-store`.

### Tests

- Vitest:
  - `src/lib/domain/grace-lapse-dates.test.ts`: last grace day, lapse day, a run on the day before / on / after each boundary, and grace days left, for month ends, the year end, leap years (2028, 2100 not, 2000 yes) and 0 grace days.
  - `src/app/api/jobs/renewals/route.test.ts`: 401 without details for no / wrong / truncated / extended / differently cased secret, other schemes and headers, and an unset or short server secret; the proxy treats the route as public; run date only outside production; 400 for bad bodies; 500 without leaking database messages; failed members and orgs logged.
- SQL (`bash supabase/tests/run.sh renewals_security renewals_concurrency`):
  - `supabase/tests/renewals_security.test.sql`: a member cannot change their own status, expiry, joined date or level (directly, through `change_member_status()`, as a grace or lapsed member, or by running the job) but can still edit their name; a treasurer changes status and expiry in their own org only, and another org's owner cannot either; Org A's reminder emails and `renewal_reminders` are invisible to Org B's owner and admin, to members of both orgs (even their own reminder), to anon, and cannot be changed or deleted by Org B; nobody but the job writes `renewal_reminders` / `renewal_runs`; `grace_ends_on()` gives the same dates as the Vitest cases.
  - `supabase/tests/renewals_concurrency.test.sql` (commits its fixtures, uses dblink): two runs one after the other and two runs at the same time each create exactly one invoice, one reminder and one email per member per milestone and one grace / lapse change, with invoice numbers used once and without gaps; a member whose invoice insert fails is recorded (id + SQLSTATE only, no message or email) and the other members and orgs are processed; an org whose run fails is rolled back as a whole, counted in `failed_organizations`, and the orgs after it still run.
- Playwright: `e2e/renewals-grace-lapse.spec.ts` (local stack only; needs `RENEWALS_JOB_SECRET` and `SUPABASE_SERVICE_ROLE_KEY` in `.env.local`): the job route refuses calls without the secret; with fake run dates a member gets the renewal invoice 30 days before expiry, is in grace the day after expiry (listed under "In grace period"), still in grace on day 30, lapsed on day 31 (reasons under "Recent grace, lapse and reinstatement"), sends a GCash proof for the renewal invoice, and is active again with a later expiry once the owner confirms it ("reinstated after lapse"). The fake-date runs process every org of the local database.

## Polish (MEM-07-4)

### Wording and status

- **Status history reasons** written by the job are plain words, with dates as "31 Dec 2026" (no ISO dates or status codes):
  - active → grace: `Grace period started: renewal not paid by the expiry date, 31 Dec 2026`
  - grace → lapsed: `Grace period ended: renewal not paid within 30 days after the expiry date, 31 Dec 2026` ("1 day"; with 0 grace days `Grace period ended: renewal not paid by the expiry date, 31 Dec 2026 (no grace period)`)
  - Payment reasons were already plain (`Payment confirmed for invoice INV-00012 (renewed during grace period)` / `(reinstated after lapse)`) and do not change.
- **Grace and Lapsed are never colour alone.** `memberStatusExplanation()` (`src/lib/domain/member-status-explanation.ts`) gives one plain sentence per audience (officer, member). It is shown under the status on the members list and member page (`MemberStatusBadge explain`), on the member dashboard card (`MembershipSummary`), and in each grace item on the Renewals page. The status history list reads "Active to Grace period" to screen readers (the arrow is hidden).
- **Dates on the Renewals page** use `formatPlainDate()` (`31 Dec 2026`), the same as the emails and reasons.

### Reminder emails

- Each `renewal.reminder` outbox row now also stores `subject`, `text` and the org's `grace_days` at the time, built by the database: subject `Your <org> membership ends on 31 Dec 2026` (`ends today, 31 Dec 2026` on day 0); the text has the member, level, member number, "ends in 7 days, on 31 Dec 2026", `Renewal invoice INV-00012: ₱1,500.50, due 31 Dec 2026.`, what happens if it is not paid (grace, then lapse) and who sent it. The raw fields (`amount_centavos`, `expires_on`, `milestone`, ...) stay for code.
- `renewalReminderEmail(payload)` (`src/lib/domain/renewal-reminder-email.ts`) returns the stored subject and text, or builds the same wording from the raw fields of rows queued before MEM-07-4. The future outbox viewer (`/admin/outbox`, MEM-09) should use it.
- **Renewals page → Reminder emails** (owners, admins and platform admins, who can read the outbox): the last 10 reminders with recipient, queued date, subject and text. The text wraps at 375 px (no sideways scrolling). Treasurers do not see this section (the outbox is not theirs to read).

### Database

Migration `20261216045427_renewals_polish.sql`: pure helpers `format_plain_date(date)` (`31 Dec 2026`, mirrors `formatPlainDate()` in `src/lib/domain/plain-date.ts`), `format_php(centavos)` (`₱1,500.50`, mirrors `formatPhp()`), `grace_started_reason()`, `grace_ended_reason()` (mirror `graceStartedReason()` / `graceEndedReason()` in `grace-lapse.ts`), `renewal_reminder_subject()` and `renewal_reminder_text()` (mirror `renewal-reminder-email.ts`); not callable by anon. A new version of `process_org_renewals()` that differs from MEM-07-2 only in the two reasons and the reminder payload.

### Tests

- `supabase/tests/renewals_polish.test.sql`: plain dates and pesos, the job's reasons (no ISO dates or codes), the reminder's subject and text with ₱1,500.50 and 17 Mar 2031, the raw fields kept, anon cannot call the helpers. `renewals_grace_lapse.test.sql` checks the new reason texts.
- Vitest `src/lib/domain/renewals-polish.test.ts`: `formatPlainDate()`, the reminder subject and text (same text as the SQL function), old payloads rendered from raw fields, non-reminder payloads ignored, the status explanations. `grace-lapse.test.ts` and `grace-lapse-dates.test.ts` check the new reasons.
- Playwright `e2e/renewals-a11y.spec.ts` (local stack; runs only "today's" job for its own org, so it is safe on a shared local stack): axe at 375 px and 1440 px on the Renewals page, members list, a lapsed member's page, officer invoices, the member's invoices and dashboard; the reminder shows ₱500.00 and the expiry as "31 Dec 2026"; plain reasons; Grace and Lapsed explained; no sideways scrolling. `e2e/renewals-grace-lapse.spec.ts` checks the new reasons.


## Stretch (MEM-07-5)

### Renewals board

**`/o/[slug]/renewals/board`** (button **Renewals board** on the Renewals page): who to remind, as of today in Manila, in three lists with their counts. The lists sit side by side from `lg` and stack on phones; each list is a region named by its heading, and the heading carries the count ("In grace period 3 members"), so the count stays with its list at 375 px.

| List | Who | Mirrors |
|---|---|---|
| **Due in the next 30 days** | `active`, level not lifetime, `expires_on` from today to today + 30 days (the members the daily job handles; a member expiring today is included) | `isDueForRenewal()` |
| **In grace period** | status `grace` | |
| **Lapsed this month** | status `lapsed` and the latest change to `lapsed` in `member_status_history` falls in today's Manila calendar month (00:00 Manila on the 1st counts; 23:59 Manila on the last day of last month does not) | |

Each member shows member number, name (link to the member), level, expiry date ("16 Dec 2026") and the **open amount** in ₱: the balance of their open invoices (amount minus confirmed payments; pending and rejected payments, paid, void and waived invoices do not count). Lists are sorted by expiry date, then name. Empty lists show an empty state; `loading.tsx`, `error.tsx` and a load-error notice cover the other states.

### One-click reminder to a list

- Owners and admins see one button per list that names its audience: **Send reminder to 12 members in grace**, **Send reminder to 1 member due in the next 30 days**, **Send reminder to 3 members who lapsed this month** (disabled when the list is empty). It opens a confirmation dialog (`ConfirmDialog`: Cancel first and focused, focus returns to the button).
- Confirming calls the server action `sendBoardReminders(slug, segment)`: it checks the session and the owner/admin role of the org from the slug (403 otherwise), validates the segment with zod (`due` / `grace` / `lapsed`), sends nothing else, then calls `rpc("send_renewal_board_reminders")`. The database picks the members (same rules, today in Manila) and their addresses from the member rows, and queues **one outbox row per member** (`template = 'renewal.board_reminder'`, status `queued`; payload: `segment`, `member_id`, `member_name`, `member_no`, `level_name`, `expires_on`, `open_amount_centavos`, `org_name`, `subject`, `text`). The screen announces the count ("3 reminder emails queued for members in grace. They are in the Outbox; no real email is sent."). Errors show a plain message without database details.
- Sending again queues another reminder for each member (the dialog says so). One audit row `renewals.board_reminder` per send with the segment, the day and the count.
- The email, as the member reads it (₱ with 2 decimals, dates as "1 Mar 2031"):
  - subject: `Reminder: your <org> membership ends on 15 Mar 2031` (due), `Reminder: your <org> membership is in its grace period`, `Your <org> membership has lapsed`;
  - text: greeting, the membership with level and member number and what happened ("ends on …" / "ended on … and is now in its grace period" / "has lapsed. It ended on …"), `Amount still open: ₱1,500.50. You can pay it from your member page.` (or a line asking them to contact the org when nothing is open), and the org's name.
- **Treasurers** and **platform admins** see the board read-only (no buttons, a note that only owners and admins can send); **members** get 403.

Rules in TypeScript: `src/lib/domain/renewals-board.ts` (`boardSegment`, `openAmountCentavos`, `buildBoardLists`, button and message wording, `boardReminderSubject` / `boardReminderText`, `canViewRenewalsBoard`, `canSendBoardReminders`). Loader: `src/lib/renewals-board.ts` (reads under the caller's RLS).

### Database

Migration `20261216064121_renewals_board.sql` (no new table):

| Function | Use |
|---|---|
| `renewal_board_segment(status, level_period, expires_on, lapsed_at, today)` | Pure: the list a member is in, or null. Mirrors `boardSegment()` |
| `renewal_board_members(org, today)` | Internal (service role only): the three lists with level, expiry, email and open amount |
| `renewal_board_reminder_subject()`, `renewal_board_reminder_text()` | The email; mirror `boardReminderSubject()` / `boardReminderText()` |
| `send_renewal_board_reminders(p_org, p_segment) → integer` | Owner/admin of the org: queues one reminder per member in the list today (Manila); audit `renewals.board_reminder`. 42501 for anyone else (treasurer, member, platform admin, another org), 22023 for an unknown segment |

The outbox viewer labels the rows "Renewal reminder (renewals board)".

### Tests

- Vitest `src/lib/domain/renewals-board.test.ts`: the list rules (expiring today, 30 vs 31 days out, expired but still active, lifetime, suspended/archived/pending, year end; grace; lapsed this month, **lapsed last month**, the Manila month boundary on both sides, a year earlier, no recorded lapse, December vs January), open amounts, sorting, button and message wording, the email text (same as the SQL), roles. `src/app/(app)/o/[slug]/renewals/board/actions.test.ts`: owner/admin queue each segment; treasurer, member, platform admin, unknown or malformed slug get 403; unknown segments refused; no address, member or date sent; empty list, error messages.
- SQL `supabase/tests/renewals_board.test.sql`: the same list cases, the lists of one org on fixed days (expiring today in, 31 days out, lifetime and lapsed last month out; February vs March lapses), open amount after confirmed payments, the email text, sending (one queued row per member to the member's own address, stored text, audit rows with counts), refusals for treasurer, member, platform admin, another org's admin and anon, unknown segment, internal function not callable.
- Playwright `e2e/renewals-board.spec.ts` (local stack): counts and member details in the three lists, stacked at 375 px with the counts visible and three columns at 1440 px, axe on the board and the confirmation dialog at both widths, Cancel queues nothing, confirming queues exactly one outbox row for the member in grace and announces it, treasurer read-only, member 403.
