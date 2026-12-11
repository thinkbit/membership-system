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
