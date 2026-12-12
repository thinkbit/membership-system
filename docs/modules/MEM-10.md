# MEM-10 Reports & dashboard

- `/o/[slug]/dashboard` shows an org's KPIs to its owners, admins and treasurers (platform admins read-only; members get 403). `/admin` lists every org with a link to its dashboard.
- **Members by status**: one count per status on `members`, the same rows (and RLS) as the members table.
- **Renewals due in 30 days**: active members whose `expires_on` is today through today + 29 days, using the Manila date (`renewalWindow()` in `src/lib/domain/dashboard.ts`).
- **Dues collected this month / this year**: confirmed payments whose `confirmed_at` falls in the Manila calendar month or year (`manilaMonthPeriod()` / `manilaYearPeriod()`, half-open ranges starting at 00:00 Manila), shown with `formatPhp()`. Summed in the database by `membership.dues_collected_centavos(org, period_start, period_end)` (SECURITY INVOKER; finance officers and platform admins only; rejects an empty, reversed or longer-than-a-year period). Migration `20261209061600_dashboard_kpis.sql`; it adds no tables.

## SQL tests

- `dashboard_kpis.test.sql`: dues collected sums only confirmed payments of one org inside Manila month/year boundaries; members, anon and other orgs' officers are refused.
