# MEM-06 Dues & payments

## Core (MEM-06-1)

### Screens

- **`/o/[slug]/invoices`** (linked from the org header for officers and platform admins): owners, admins and treasurers **issue an invoice** to a member: member (pending payment, active, grace, lapsed or suspended; by name), amount in ₱ (typed as `1,250.50`, filled in from the member's level dues when empty), due date (default today + 14 days, Manila), period start (default today) and optional period end. Below, the **100 newest invoices** with number, member, amount, due date, period, status and a "Proof to review" badge when a payment is pending. Platform admins see the list read-only; members get 403. Empty state, `loading.tsx`, `error.tsx`.
- **`/invoices`** (member nav "Dues & invoices"): the signed-in member's **own open invoices**, grouped by organization, oldest due first, each with invoice number, amount in ₱ (2 decimals) and due date. For each invoice the member picks **GCash** or **Bank transfer**, types the **reference number** and uploads a **screenshot** (JPG/PNG/WebP or PDF, up to 5 MB). Afterwards the invoice shows "Pending review" with the method and reference, and **stays open** until an officer confirms it (MEM-06-2). A rejected proof shows a notice and the form again. Empty state (no membership / nothing to pay), `loading.tsx`, `error.tsx`.

### Rules

- **Numbers:** `INV-` + the org's `invoice_no` counter, 5 digits (same counter and format as first invoices from MEM-04 and renewal invoices from MEM-07). The number is taken in the same transaction as the insert, so a refused invoice uses no number.
- **One invoice per member per period:** a member can have at most one `open` or `paid` invoice per `period_start`. A second one is refused with "This member already has invoice INV-00007 for this period. Void or waive it before issuing a new one." Void and waived invoices do not count. Period start is required on this screen so the rule always applies.
- **Money:** amounts are parsed with `parsePhp()` (`₱1,250.50` → `125050` centavos), must be ₱0.01 to ₱1,000,000.00, and are shown with `formatPhp()`.
- **Payments from members:** method `gcash` or `bank` (cash is for officers, MEM-06-2); reference number normalised to upper case without spaces, 4–40 letters, digits or dashes, not already used by another non-rejected payment in the org with the same method; amount = the invoice amount (never typed by the member); at most one pending payment per invoice.
- **Proof files:** type read from the file bytes, stored at `payment-proofs/<org_id>/<member_id>/<uuid>.<ext>` (no client file name). Members cannot delete proofs (they are evidence), so the action checks ownership, open status and pending proofs before uploading.

TypeScript rules (used by the forms, actions and unit tests): `src/lib/domain/invoices.ts` (`findPeriodConflict`, `parseIssueInvoice`, `parseSubmitPayment`, `validateProofFile`, `paymentProofPath`, error-message mapping). Data loaders: `src/lib/invoices.ts`. Server actions: `src/app/(app)/o/[slug]/invoices/actions.ts` (`issueInvoice`) and `src/app/(app)/invoices/actions.ts` (`submitPaymentProof`); both validate with zod and the database checks everything again.

### Database

Migration `20261211005621_dues_payments_core.sql` (the `invoices`, `payments` and `receipts` tables already exist from the data foundation):

| Change | Purpose |
|---|---|
| `issue_invoice(org, member, amount_centavos, due_on, period_start, period_end)` | SECURITY DEFINER. Owner/admin/treasurer of the org (42501 otherwise). Locks the member row, refuses applicants, rejected and archived members (22023 `member_not_billable`), unknown members (P0002), bad amounts or periods (22023), and a second open/paid invoice for the same member and `period_start` (23505, hint `duplicate_period`, details = existing number). Takes the number, inserts, writes `audit_log` `invoice.issue`. Returns `{id, invoice_no}` |
| `submit_payment(invoice, method, reference_no, proof_path)` | SECURITY DEFINER. Only for the caller's own invoice (`members.profile_id = auth.uid()`, P0002 otherwise, officers included). Refuses non-open invoices (55000 `invoice_not_open`), a pending payment (55000 `payment_pending`), a reused reference (23505 `reference_used`), a bad method/reference (22023), and a proof path that is not `<org_id>/<member_id>/<file>` of that invoice or not in `payment-proofs` (22023 `invalid_proof`). Inserts a `pending` payment with the invoice amount, writes `audit_log` `payment.submit`. Returns `{id, status, invoice_no}` |
| Index `payments_one_pending_per_invoice` | At most one pending payment per invoice |
| Policy `payments_insert_own_pending` dropped | Members insert payments only through `submit_payment()` (the policy let them choose the amount and proof path). Officers keep `payments_insert_finance` |

Errors carry a `hint` that `issueInvoiceErrorMessage()` / `submitPaymentErrorMessage()` turn into messages.

### SQL tests

`supabase/tests/dues_payments_core.test.sql` (32 checks): sequential numbers for treasurer and owner, 125050 centavos stored, the duplicate-period refusal uses no number, a voided period can be re-issued, input checks, who may issue (member, other org's admin, anon refused; admin of own org allowed), members see only their own invoices, direct member inserts denied, every `submit_payment()` refusal, the invoice staying open, re-submitting after a rejection, and the audit rows. Run with `bash supabase/tests/run.sh dues_payments_core`.

### Not in this stage

Payments queue (confirm/reject), receipts and PDF, marking paid / extending membership, waivers, and the officer email on proof submission are MEM-06-2. `/admin/payments` (platform admin) is still a placeholder.

## Complete (MEM-06-2)

### Screens

- **`/o/[slug]/payments`** (org header "Payments", for officers and platform admins): the **payments queue**. Every pending proof, oldest first, with the **proof image** (or an "Open PDF proof" link; short-lived signed Storage link), member, invoice number and period, **amount**, **method**, **reference number**, date sent, and the invoice amount with a "Does not match" badge when they differ. Owners, admins and treasurers **Confirm** or **Reject** each one; each button opens a dialog that says what will happen (for confirm: "Invoice INV-00012 is marked paid and a receipt is issued with the next receipt number. Ana becomes active until 31 Dec 2027."). Rejecting needs a **reason** (3–500 characters), which the member sees. After a review the page shows a notice with the receipt download. Below, **Recently reviewed** (50 newest): status, who reviewed and when, the rejection reason, and the **receipt PDF** link. Platform admins see the queue read-only; members get 403. Empty states for both lists, `loading.tsx`, `error.tsx`.
- **`/o/[slug]/receipts/[receiptId]`**: the receipt **PDF** (download) for officers and platform admins of the org. The receipt must belong to the org from the slug.
- **`/o/[slug]/invoices`** (from MEM-06-1): an open invoice without a pending proof has a **Waive** button that opens a form needing a **reason**; the invoice then shows **Waived** with the reason. Paid invoices link to their receipt PDF; "Proof to review" links to the queue.
- **`/invoices`** (member, from MEM-06-1): a rejected proof shows the officer's **reason** with the upload form again; a new section **Paid and waived** lists settled invoices with the **receipt PDF** (paid) or the waiver reason.
- **`/invoices/receipts/[receiptId]`**: the member's own receipt PDF (only receipts of the caller's member rows; 404 otherwise).
- **`/admin/payments`** (platform admin): read-only count of proofs to review and open invoices per organization, linking to each org's queue (replaces the placeholder).

### Rules

- **Confirm** (owner/admin/treasurer, pending payment, open invoice): the payment becomes `confirmed` with `confirmed_by` = the officer and `confirmed_at` = now; the invoice becomes `paid`; the member is activated or extended (below); **one receipt** is issued with the org's next `receipt_no` (`OR-` + 5 digits, same format as the seed); a `payment.confirmed` email is queued to the member's address from the database; `audit_log` gets `payment.confirm` with before/after. All in one transaction, so a refused confirm uses no receipt number.
- **Membership after a paid or waived invoice** (`membershipAfterPayment()` in `src/lib/domain/payments.ts` = `membership.membership_after_payment()`):
  - the covered period ends on the invoice's period end, or one level period from its start (or today) when it has none (`renewal_period_end()`: 31 Dec for calendar-year orgs, +1 year −1 day for anniversary, +1 month −1 day for monthly); a lifetime level never has an expiry (MEM-06-3: even when the invoice has a period end);
  - `expires_on` moves to that end and is **never shortened**; an empty `joined_on` becomes the earlier of today and the period start;
  - `pending_payment`, `grace` and `lapsed` become **active** when the new expiry is today or later; `active` stays active (extended by one period: renewal invoices start the day after the expiry); `suspended` stays suspended (dates still extend); archived and other members are unchanged;
  - a status change is recorded in `member_status_history` with the reason "Payment confirmed for invoice INV-…" (or "Invoice INV-… waived: …") and the officer; a `pending_payment` member without a member number gets the next one.
- **Reject** (pending payment, reason 3–500 characters): the payment becomes `rejected` with the reason, reviewer and time; the **invoice stays open** and the member can send a new proof (the reference number is free again); a `payment.rejected` email with the reason is queued; `audit_log` `payment.reject`.
- **Waive** (open invoice, reason 3–500 characters, refused while a proof waits for review): the invoice becomes `waived` with `waived_reason`; the waived period counts as covered, so the member is activated / extended like a paid invoice (otherwise a waived renewal would still lapse them); `audit_log` `invoice.waive`. Paid, void and waived invoices cannot be waived.
- **Receipt PDF:** generated on request from the receipt row (no file is stored; `receipts.pdf_path` stays empty for new receipts). A4, org name, receipt number, date and time (Manila), member and member number, invoice and period, method and reference, and the **amount in ₱** (2 decimals). It notes that it acknowledges payment of dues and is **not a BIR-registered official receipt**. Built with a small dependency-free PDF writer (`src/lib/pdf/simple-pdf.ts`, standard Helvetica, WinAnsi text so ñ/é work; the ₱ sign is drawn as a P with two bars because the standard fonts have no ₱ glyph).

Server actions: `src/app/(app)/o/[slug]/payments/actions.ts` (`reviewPayment`, confirm or reject) and `src/app/(app)/o/[slug]/invoices/actions.ts` (`waiveInvoice`); both validate with zod, look the row up inside the org from the slug, and the database checks everything again. Loaders: `src/lib/payments.ts`.

### Database

Migration `20261211010808_dues_payments_complete.sql`:

| Change | Purpose |
|---|---|
| `payments.rejected_reason` | Why the proof was rejected (1–500 characters, only on rejected payments) |
| `membership_after_payment(status, joined_on, expires_on, period_start, period_end, level_period, membership_year, today)` | Pure rule above (immutable) |
| `apply_invoice_to_membership(invoice, reason)` | Internal, SECURITY DEFINER, no grants. Locks the member, applies the rule, gives a member number when needed |
| `confirm_payment(payment)` | SECURITY DEFINER. Finance officers of the payment's org (P0002 `payment_not_found` for anyone else, so "not yours" and "missing" look the same). Refuses a reviewed payment (55000 `payment_not_pending`, details = status) and a non-open invoice (55000 `invoice_not_open`). Returns `{payment_id, invoice_id, invoice_no, receipt_id, receipt_no, member_status, expires_on}` |
| `reject_payment(payment, reason)` | SECURITY DEFINER. Same access; 22023 `invalid_reason`; 55000 `payment_not_pending`. Returns `{payment_id, invoice_id, invoice_no, invoice_status}` |
| `waive_invoice(invoice, reason)` | SECURITY DEFINER. Finance officers (P0002 `invoice_not_found`); 22023 `invalid_reason`; 55000 `invoice_not_open` / `payment_pending`. Returns `{invoice_id, invoice_no, status, member_status, expires_on}` |
| Policies | Dropped `payments_update_finance`, `payments_delete_finance`, `receipts_insert/update/delete_finance`: payments are reviewed and receipts issued only through the functions. `payments_insert_finance` now allows only a `pending`, unreviewed payment |
| Trigger `invoices_guard_settled` | API users cannot set or leave `paid` / `waived`, edit `waived_reason`, or change the amount, member or period of a paid/waived invoice (42501). Officers can still void an open invoice |

Lock order in all three functions: invoice, then payment, then member (the same as `submit_payment()`), so a confirm, a reject, a waiver and a new proof for the same invoice queue up instead of deadlocking.

### SQL tests

`supabase/tests/dues_payments_complete.test.sql` (57 checks): member, another org's admin, platform admin and anon cannot confirm/reject/waive; confirming records officer and time, marks the invoice paid, moves an active member's expiry to the period end, issues `OR-` + next number exactly once, a second confirm is refused and uses no number, queues the email to the member's own address, audits; a lapsed member and a `pending_payment` member without a number become active (31 December for a calendar-year org, next member number, history row with reason and officer); receipt numbers run without gaps; rejecting needs a reason, keeps the invoice open, gets no receipt, cannot then be confirmed, emails and audits, and the member reads the reason and sends a new proof; waiving needs a reason, is refused with a pending proof and for a paid invoice, shows the reason and extends the member, audits; officers cannot confirm by update, insert receipts, mark paid, reopen or waive directly, or insert a confirmed payment, but can still void; receipts are visible to their member only; `membership_after_payment()` cases. Run with `bash supabase/tests/run.sh dues_payments_complete`.

Vitest: `src/lib/domain/payments.test.ts` (access, the membership rule with the same cases as the SQL test plus month/lifetime/anniversary, the confirm preview text, reason validation, error messages), `src/lib/pdf/receipt.test.ts` (valid PDF structure and xref offsets, ₱ amount, Latin-1 names and escaping, Manila time, file names), `src/app/(app)/o/[slug]/payments/actions.test.ts` and `src/app/(app)/o/[slug]/invoices/waive-action.test.ts` (roles, crafted ids, another org's rows, reviewed / closed rows, missing reasons, error mapping), `src/app/(app)/o/[slug]/receipts/[receiptId]/route.test.ts` (officer and member receipt routes: scope, 403/404, headers).

### Not in this stage

Officer-recorded cash payments (a screen to record and confirm cash in one step), voiding from the screen, and an outbox template viewer for `payment.confirmed` / `payment.rejected` (MEM-09).

## Test (MEM-06-3)

Tests and a security pass over everything above, plus three small fixes (each with a test that fails without it).

### Fixes

Migration `20261211012805_dues_payments_test_fixes.sql`:

| Fix | Before | Now |
|---|---|---|
| Proof types | WebP was accepted (bucket, form and server action) | **JPG, PNG or PDF** only, up to 5 MB: `validateProofFile()` / `sniffProofType()` read the bytes, the `payment-proofs` bucket allows only `image/jpeg`, `image/png`, `application/pdf`, and `submit_payment()` refuses a stored file whose `mimetype` or `size` is outside the limits (22023 `invalid_proof_type`, shown on the file field). Existing WebP proofs still display |
| Reference reuse across methods | The unique index was per (org, **method**, reference), so a GCash reference could be sent again as a "bank" payment | One live payment per reference **per org, any method**: `submit_payment()` checks first (23505 `reference_used`, "This reference number was already used for another payment."), and the index `payments_org_reference_any_method_key (org_id, reference_no) where status <> 'rejected'` replaces `payments_org_reference_key` as the race backstop. A rejected payment still frees its reference; another org may use the same number |
| Lifetime expiry | A lifetime member who paid (or was waived) an invoice **with a period end** got that date as `expires_on`, so their membership would end | `membership_after_payment()` and `membershipAfterPayment()` always give a lifetime level no expiry |

### Tests

| File | What it proves |
|---|---|
| `src/lib/domain/payments-expiry.test.ts` | Expiry after a confirmed payment: yearly (calendar and anniversary, renewals, leap day), monthly (renewal, 31st of the month), lifetime (with and without a period end, moving to lifetime); applying the same period twice does not move the expiry again |
| `src/lib/domain/payment-proof.test.ts` | JPG/PNG/PDF accepted by their bytes; WebP, GIF and HTML refused; exactly 5 MB accepted, one byte more refused; database refusals mapped to clear field messages |
| `src/app/(app)/invoices/actions.test.ts` (added cases) | The server action refuses a WebP named `.png` and a file over 5 MB **before uploading**, stores JPG/PDF under their real type whatever the browser said, and never shows raw database errors |
| `src/lib/payments.test.ts` | The queue signs proof links for at most 10 minutes (`PROOF_URL_SECONDS` = 600), only for files in the org's own folder of the private bucket, and reads only the org's rows |
| `supabase/tests/dues_payments_security.test.sql` (120 checks) | Members read exactly their own invoices, payments, receipts and proof files (not another member's, not another org's; anon nothing); a member submits only for their own open invoice and cannot confirm, reject, waive, issue or write finance rows directly; the bucket is private, 5 MB, JPG/PNG/PDF, and WebP / oversized / missing / another member's files are refused; reference reuse (same method, other method, another member) refused, another org may reuse it, a rejection frees it; a treasurer reads and manages finance rows only in their org; a platform admin reads both orgs' rows but cannot write any; confirming twice gives one receipt, one number, one email, one audit row and one extension; yearly / monthly / lifetime expiry end to end and in `membership_after_payment()` |
| `supabase/tests/dues_payments_concurrency.test.sql` (11 checks, dblink) | The treasurer and the owner confirming one payment **at the same time**: one success, one `payment_not_pending`, one receipt and the membership extended once. Two members sending the same reference at the same time (GCash and bank): one payment, the other `reference_used` |
| `e2e/dues-payments.spec.ts` (Playwright) | An owner creates an org and invites a treasurer; a visitor applies and is approved (first invoice); the member uploads a **GCash proof**; a member opening the queue sees 403; the **treasurer confirms** it (proof shown through a signed link); the member is active and **downloads the receipt PDF** (`%PDF-`, receipt and invoice numbers, ₱500.00, reference) |

Run: `npm test`, `bash supabase/tests/run.sh dues_payments_security dues_payments_concurrency`, and `npm run test:e2e -- e2e/dues-payments.spec.ts` (local stack).

### Security check (this module's code)

- **Authorization:** `issueInvoice`, `reviewPayment` (confirm/reject) and `waiveInvoice` call `requireUser()`, look the org up from the slug and call `forbidden()` (403) unless the caller is an owner, admin or treasurer (platform admins too); the database functions check the role again. `submitPaymentProof` checks the invoice belongs to the caller's own member row before uploading. Receipt routes: officers only within the slug's org, members only their own receipts (404 otherwise). `/admin/payments` is behind `requireRole("admin")` and RLS.
- **Validation:** every action parses its input with zod on the server (ids as UUIDs, amounts with `parsePhp()`, dates, reasons 3–500 characters, method, reference number, file bytes and size), and the SQL functions re-check everything.
- **Errors:** actions map database errors by hint to fixed messages and log only the error code; error boundaries show a plain message, never the raw error.
- **Note:** `/o/[slug]/payments` has a `loading.tsx`, so Next starts streaming before `forbidden()` runs and the 403 page is sent with HTTP status 200. No queue data is rendered (checked in the Playwright test); server actions still answer 403.
