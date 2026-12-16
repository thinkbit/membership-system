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
