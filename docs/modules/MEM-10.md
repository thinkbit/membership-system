# MEM-10 Reports & dashboard

- `/o/[slug]/dashboard` shows an org's KPIs to its owners, admins and treasurers (platform admins read-only; members get 403). `/admin` lists every org with a link to its dashboard.
- **Members by status**: one count per status on `members`, the same rows (and RLS) as the members table.
- **Renewals due in 30 days**: active members whose `expires_on` is today through today + 29 days, using the Manila date (`renewalWindow()` in `src/lib/domain/dashboard.ts`).
- **Dues collected this month / this year**: confirmed payments whose `confirmed_at` falls in the Manila calendar month or year (`manilaMonthPeriod()` / `manilaYearPeriod()`, half-open ranges starting at 00:00 Manila), shown with `formatPhp()`. Summed in the database by `membership.dues_collected_centavos(org, period_start, period_end)` (SECURITY INVOKER; finance officers and platform admins only; rejects an empty, reversed or longer-than-a-year period). Migration `20261209061600_dashboard_kpis.sql`; it adds no tables.

## SQL tests

- `dashboard_kpis.test.sql`: dues collected sums only confirmed payments of one org inside Manila month/year boundaries; members, anon and other orgs' officers are refused.

## Complete (MEM-10-2)

The dashboard (`/o/[slug]/dashboard`, officers and read-only platform admins) adds three report sections under "Members by status". Each loads on its own (`<Suspense>` with a skeleton announced as "Loading …"), so a slow or failing report never hides the others, and each has an empty state (`EmptyState`) and an error message (`Notice tone="error"`, no database details; the server log gets the SQLSTATE and message).

### New and lapsed members (chart)

- One pair of bars per **Asia/Manila month**, the 12 months ending with the current month (always 12, zeros included).
- **New** = members whose `joined_on` (set on the first confirmed payment) is in the month, up to today.
- **Lapsed** = distinct members with a status change to `lapsed` (from grace, normally by the daily job) whose `changed_at`, in Manila time, is in the month. The initial history row written when a member is created (no `from_status`) is not a lapse; a member who lapses twice in a month counts once.
- Accessible chart without a library (HTML/CSS bars): legend (text, not colour alone), value labels above bars from `sm` up, a one-sentence `role="img"` summary, and "Show the numbers as a table" with every month (`Table`, row headers). Colours are the theme tokens `chart-1` (brand) and `chart-5` (amber), CVD-separable; the table is the relief for the amber bar's low contrast.
- Empty when every month is zero: "No new or lapsed members in the last 12 months".

### Retention rate

- **Retention rate = members who renewed ÷ members due to renew**, shown with one decimal (`44.4%`) and the counts ("4 of 9 members due to renew did renew"). The formula and the dates are explained on the screen.
- **Window:** the 12 months before today (Manila), today excluded: `today − 12 months … today − 1 day`.
- **Due to renew:** distinct members with a membership term that ended in the window. A term ends at the `period_end` of a paid or waived invoice, or at the member's current `expires_on` (covers members imported without invoices). Lifetime levels have neither. Applied, pending-payment and rejected members are ignored.
- **Renewed:** for the member's latest term ending in the window, a paid or waived invoice whose period starts the next day exists: paid early, on time, during grace, or after lapsing (reinstated). Members still in their grace period count as not renewed yet.
- Empty when nobody was due ("No renewals were due in the last 12 months"); the formula is still shown.

### Dues ageing

- Open invoices whose `due_on` is before today (Manila), by days overdue = today − `due_on`: **0–30** (1–30 days), **31–60**, **over 60** (61+). Each bucket shows the ₱ total (`Amount`, 2 decimals, integer centavos) and the number of invoices, plus the overall total. Paid, waived and void invoices and invoices due today or later are not overdue.
- Empty when nothing is overdue ("No overdue invoices").

### Database

Migration `20261215182933_dashboard_reports.sql` (no new tables):

| Function | Returns |
|---|---|
| `dashboard_member_flow(org, as_of date default null)` | 12 rows `month, new_members, lapsed_members`, oldest first |
| `dashboard_retention(org, as_of date default null)` | 1 row `window_start, window_end, due_members, renewed_members` |
| `dashboard_dues_ageing(org, as_of date default null)` | 3 rows `bucket ('0-30','31-60','over-60'), invoice_count, total_centavos` |
| `dashboard_assert_viewer(org)` | Raises 42501 unless the caller is an owner/admin/treasurer of the org or a platform admin |

All are `SECURITY INVOKER` (RLS on `members`, `member_status_history` and `invoices` still applies), `set search_path = ''`, executable by `authenticated` only (not `anon`), and refuse members and other orgs' officers with 42501. `as_of` is a Manila date and defaults to today in Asia/Manila; the app leaves it out, the SQL tests pin it. New partial indexes: `members (org_id, joined_on)`, `invoices (org_id, period_end)` and `invoices (org_id, member_id, period_start)` for paid/waived invoices.

Code: loaders `src/lib/reports.ts` (zod-checked results), rules mirrored in `src/lib/domain/reports.ts` (`daysOverdue`, `ageingBucket`, `bucketOverdueInvoices`, `retentionRate`, `formatPercent`, `retentionWindow`, `lastMonths`, `chartScale`), widgets in `src/components/reports/`.

### Tests

- `supabase/tests/dashboard_reports.test.sql`: hand-counted fixtures in three fresh orgs with `as_of = 2031-06-15`. Chart: new members on 1 and 31 July, not 30 June or after `as_of`; lapses at the Manila month edges (00:00 Manila on 1 July is still 30 June in UTC), one per member per month, initial rows and other statuses ignored, other orgs' lapses not counted (`2030-07:2/1 … 2031-06:1/1`). Retention `4 of 9` (on time, waived, first day of the window and monthly renewals count; grace, voided renewal, unpaid, imported and stopped monthly members do not; a term ending the day before the window, today, later or on a lifetime level is not due), `3 of 10` one day later, `0 of 0` with nobody due. Ageing `0-30: 2 / ₱300.50`, `31-60: 2 / ₱700.00`, `over-60: 2 / ₱1,100.25` (1, 30, 31, 60, 61 days; due today, tomorrow, paid, void and waived excluded), one day later, default `as_of`, empty org. Seed data: the ageing totals and the month of the seed lapses equal a plain SQL count; no seed member joined in the last 12 months. Access: members, anon, other orgs' owners/admins and a null org get 42501; the org's treasurer and a platform admin get the same numbers as the owner.
- Vitest: `src/lib/domain/reports.test.ts` (days overdue across month/year ends and leap years, bucket edges, the SQL fixture bucketed in TypeScript, retention rate and percent formatting, the 12-month Manila window at midnight, chart scale, result schemas) and `src/components/reports/report-widgets.test.tsx` (loading, error, empty and data states of each widget, ₱ formatting, the chart's summary and table).
- Playwright: `e2e/dashboard-reports.spec.ts`: a new org's owner sees the three sections with their empty states and the retention formula, no error, axe clean and no sideways scroll at 375 px and 1440 px.

Demo note: the fake seed data has no member who joined in the last 12 months and no paid renewals, so on the seed orgs the chart shows only the seed lapses (30 days ago) and retention is 0%.

## Test (MEM-10-3)

### Report date (`?asOf=YYYY-MM-DD`)

- Above the reports, a "Report date" field (GET form, defaults to today in Manila) moves the new-vs-lapsed chart, the retention rate and dues ageing to an earlier day. The KPI cards and "Members by status" always show today.
- Checked on the server by `parseReportDate()` (`src/lib/domain/reports.ts`): a real calendar date from 1 January 2000 to today. Anything else (an impossible date like `2026-02-30`, text, a future date, a repeated parameter) shows a plain error under the field ("… Showing today's figures instead.") and the reports use today; the page never crashes. The checked date is passed to the database functions as `as_of`.

### Security review

| Check | Where |
|---|---|
| Report data only for officers and platform admins, on the server: the page loads the KPIs and reports only when `canViewDashboard(org.access)`; a member gets the plain org page (Members and Levels counts, HTTP 200, as MEM-02's sign-in test expects) with no KPI, report or report-date form. Every report function refuses members with 42501, which the API answers with **HTTP 403**. | `dashboard/page.test.tsx`, `dashboard_reports_security.test.sql`, `e2e/dashboard-reports-flow.spec.ts` |
| Org isolation: the org id comes from the org loaded by slug for the signed-in user (not part of it: 404); query-string values cannot change it. A crafted org id sent straight to the API (another org, a random uuid, null) gets 42501 / HTTP 403 from every report function. Org A's figures do not change when Org B gets lapses, overdue invoices and confirmed payments, and direct reads of Org B rows return nothing. | same |
| Platform admin: reads every figure of every org (same numbers as the owner) but cannot insert, update or delete members, status history, invoices, payments or the organization, and the write RPCs refuse; the report functions are `STABLE` and `SECURITY INVOKER`, so they cannot write. | `dashboard_reports_security.test.sql` |
| Errors: a failed or malformed report shows "This report could not be loaded. Refresh the page to try again." (KPIs: "Some numbers could not be loaded. Refresh to try again."); SQL, SQLSTATE, table names and other orgs' names go to the server log only. | `src/lib/reports.test.ts` |
| Inputs: the only input is the report date (above). There are no report server actions or API routes of this module. | `reports.test.ts`, `page.test.tsx` |

### Fix

- **Retention rate rounding**: `formatPercent()` rounded 2,499 of 2,500 to "100%" and 1 of 2,500 to "0%". Only exactly all or none now shows 100% / 0%; anything between is 0.1%–99.9%. Test: `src/lib/domain/reports.test.ts` ("never rounds a partial rate to 0% or 100%").

### Tests added

- `supabase/tests/dashboard_reports_security.test.sql` (49 checks): sections above, on the seed orgs plus fresh fake Org B rows and a fake platform admin.
- Vitest: `src/lib/reports.test.ts` (loader arguments, `as_of`, plain errors), `src/app/(app)/o/[slug]/dashboard/page.test.tsx` (who gets the reports, org id, report date), more cases in `src/lib/domain/reports.test.ts` (ageing at 30, 31, 60 and 61 days from real dates across month, year and leap-day ends; retention on a small org; `parseReportDate`; `manilaNoon`).
- Playwright `e2e/dashboard-reports-flow.spec.ts`, run on the local stack: a member's ₱500.00 GCash payment is confirmed and "Dues collected this month" (and this year) rise by exactly ₱500.00; the chart counts the new member; the member sees no report and gets HTTP 403 from the report API, as does the owner with another org's id; with backdated fake invoices (written with the local service role key, test setup only) retention shows 100% (1 of 1) and ageing a ₱250.00 invoice 31–60 days overdue, axe clean with no sideways scroll at 375 px and 1440 px; `?asOf=2026-02-30` shows the plain error; an earlier report date moves every report.

## Polish (MEM-10-4)

- **Plain notes for thin data** (`retentionNote()`, `memberFlowNotes()` in `src/lib/domain/reports.ts`):
  - Under the retention rate: when nobody renewed yet ("None of the 6 members whose membership ended has paid for the next period yet …"), and when fewer than 20 members were due ("… each renewal moves the rate by about 16.7 percentage points").
  - Under the chart: when no one joined or no one lapsed in the 12 months, and how many months have no bars.
  - The seed demo (3 lapses in one month, retention 0 of 6) now explains itself on screen; `supabase/seed.sql` is unchanged.
- **Chart without colour alone**: lapsed bars are striped (theme tokens `chart-5` and `background`) and outlined. The legend says "New members (solid bars, left)" and "Lapsed members (striped bars, right)". The summary sentence and the table stay.
- **KPI notes**: every card says how it is counted.
  - Members: everyone on the list, any status. Levels: archived ones included.
  - Renewals due: active members whose membership ends today or in the next 29 days.
  - Dues collected this month: payments confirmed in the Manila month; proofs waiting for review are not counted. This year: payments confirmed from 1 January to today.
  - Members by status: each member counted once, under their current status.
- **Layout**: KPI cards stack at 375 px and share one row at 1440 px (checked by bounding boxes in the e2e spec). The report date link reads "Show today". `getMemberFlow(orgId, { asOf, now })` takes an options object.
- **Accessibility checks**: `e2e/dashboard-reports-a11y.spec.ts` runs axe (WCAG 2.2 A/AA and best practices) on the dashboard in these states: empty org; populated with fake rows (a new member, a lapse, retention 1 of 5, three overdue invoices); chart table open; invalid report date. Each at 375 px and 1440 px, in light and dark mode. No critical or serious issues, and no sideways scroll. The spec also checks:
  - the chart table opens from the keyboard (Tab, Enter), with a visible focus ring;
  - the report date works with Enter;
  - the date error is linked to the field (`aria-describedby`).
