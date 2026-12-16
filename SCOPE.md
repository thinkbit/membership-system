# Membership System — SCOPE

**One-liner:** A multi-tenant membership platform for Philippine clubs and alumni groups: each organization runs its own members, dues, renewals, directory and announcements.

**Full product definition:** see the PRD, "Membership Platform — PRD" (ask the organizer for the link).

**Benchmark (do not copy branding, text or UI):** Wild Apricot for scope. RICS only as a reference for the public member verify page.

## Users
| Role | Needs |
|---|---|
| Org owner / admin | Set up the club, levels, review applications, manage members, send announcements, and handle invoices and payments |
| Treasurer | Finance only: issue invoices, confirm GCash or bank-transfer payments, issue receipts, waive dues |
| Member | Join, pay and renew from a phone, download a membership card, appear in the directory if they opt in |
| Public | Join page, verify a member's status, public directory (if the club turns it on) |
| Platform admin (ThinkBIT) | Support across orgs; read-only |

## Modules (each has 4 stages: Core, Complete, Test, Polish, plus an optional Stretch; app-wide security and end-to-end journeys are separate project tasks)
| Key | Module |
|---|---|
| MEM-01 | Organizations & onboarding |
| MEM-02 | Sign-in & roles (email code + Google, officer 2FA, audit log) |
| MEM-03 | Membership levels |
| MEM-04 | Join & applications |
| MEM-05 | Member records (table, import/export, history) |
| MEM-06 | Dues & payments (invoices, proof upload, receipts) |
| MEM-07 | Renewals & reminders (grace period, auto-lapse) |
| MEM-08 | Member portal & card (dashboard, QR card, verify page, directory) |
| MEM-09 | Communications (templates, outbox, announcements) |
| MEM-10 | Reports & dashboard |

The stage-by-stage goals are in each GitHub issue (`[MEM-03-2]` = module MEM-03, stage 2).

## Out of scope for now
Website builder, accounting/GL, live online payments, real email sending (all email goes to the `outbox` table), native mobile app, CPD tracking.

## Tech
- Next.js (App Router) + TypeScript + Tailwind + shadcn/ui, deployed on Netlify (production from the `release` branch)
- Supabase: schema `membership`, Auth, Storage, RLS on every table
- Multi-tenant: every org's rows carry `org_id`; RLS + helper functions (`has_org_role`, `is_org_member`) keep orgs apart. Officers per org: `owner`, `admin`, `treasurer`. Platform admins via `user_roles`.
- The data foundation is pre-built: `organizations`, `profiles`, `org_roles`, `membership_levels`, `members`, `member_status_history`, `applications`, `custom_fields`, `invoices`, `payments`, `receipts`, `announcements`, `outbox`, `audit_log`, `org_counters` (see README "Data model"). Use `next_number()` for member, invoice and receipt numbers. Money is integer centavos.
- **Fake seed data only. No real member or personal data (RA 10173).**

## Demo script
Create a club → add levels → a member joins from a phone → admin approves → first invoice issued → member uploads a GCash proof → treasurer confirms → receipt PDF → member downloads the QR card → public verify page shows "Active" → dashboard updates.
