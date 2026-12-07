# Membership System — SCOPE

**One-liner:** Membership management for professional bodies and associations — applications, grades, dues, renewals, CPD tracking and a public member register.

**Reference products (benchmarks only — do not copy branding, text or UI):**
- RICS — professional body model: membership grades, CPD obligations, public "find a member / verify" register.
- Wild Apricot — membership SaaS model: member database, dues and renewals, payments, member directory, communications.

**Market angle (PH):** Professional associations, chambers, alumni groups and clubs. Many professions must log CPD units (RA 10912, CPD Act of 2016) — CPD tracking is a differentiator. *Verify regulatory specifics with a professional before marketing claims.*

## Users
| Role | Needs |
|---|---|
| Applicant | Apply online, pick a grade, upload documents |
| Member | See status, renew, pay dues, log CPD, download membership card |
| Admin | Review applications, manage grades, track dues, verify CPD, export data |
| Public | Search the member directory, verify a member's status |

## MVP (must ship by Dec 11)
1. Grades / tiers with dues amount, billing period and required CPD hours
2. Application form → admin review → approve/reject → auto member number
3. Member portal: dashboard, profile, digital membership card with QR
4. Public verify page and opt-in member directory
5. Dues: renewal invoices, bank-transfer proof upload, admin "mark paid"
6. Renewal reminders (daily job → outbox) and auto-lapse after grace period
7. CPD log, admin verification, yearly summary per member
8. Admin dashboard KPIs, members table, CSV import/export

## Stretch
- PayMongo **test-mode** checkout (sandbox keys only, set by admin as env vars)
- Announcements to segments (by grade/status)

## Out of scope this week
Website builder, accounting/GL, live payments, real email sending (all emails go to an `outbox` table with a viewer page), mobile app.

## Tech
- Next.js (App Router) + TypeScript + Tailwind + shadcn/ui, deployed on Vercel
- Supabase: schema `membership`, Auth (Google), Storage bucket `membership-system-docs`, RLS on every table
- Multi-tenant: every organization's data is isolated by `org_id` + RLS; officers per org (`owner`, `admin`, `treasurer`), platform admins via `user_roles`
- Tables: `organizations`, `profiles`, `org_roles`, `membership_levels`, `members`, `member_status_history`, `applications`, `custom_fields`, `invoices`, `payments`, `receipts`, `announcements`, `outbox`, `audit_log`, `org_counters`, `user_roles` (see README "Data model")
- **Fake seed data only. No real member/personal data (RA 10173).**

## Friday demo script
Apply as a new member → admin approves → invoice issued → upload payment proof → admin marks paid → member downloads card → public verify page shows "Active" → member logs CPD → admin verifies → dashboard updates.
