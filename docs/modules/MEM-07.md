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
