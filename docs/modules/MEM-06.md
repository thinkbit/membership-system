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

## Polish (MEM-06-4)

UX and accessibility pass over every Dues & payments screen at 375 px and 1440 px. No database change.

### What changed

| Area | Now |
|---|---|
| **Status words** | One set of plain words everywhere, from `PAYMENT_STATUS_LABELS` / `INVOICE_STATUS_LABELS` (`src/lib/domain/invoices.ts`): payments **Waiting for review**, **Confirmed**, **Rejected**; invoices **Unpaid**, **Paid**, **Waived**, **Cancelled** (void). Shown by the shared `PaymentStatusBadge` / `InvoiceStatusBadge` (`src/components/dues/status-badge.tsx`), each with a decorative icon so colour is never the only cue. The invoice list's "Proof to review" badge is now a link, "Proof waiting for review" |
| **Amounts** | Shown only through `Amount` (`src/components/dues/amount.tsx`) = `formatPhp()`: `₱1,234.50`, always 2 decimals, tabular digits, never wrapped. Right-aligned in every table (`text-right` on the header and cells) and on the right of each phone card |
| **Tables** | Officer **Recent invoices** and **Recently reviewed** payments are real tables (caption, `th scope`, row header = invoice number) from the `md` breakpoint; on phones each row is a card, so nothing scrolls sideways at 375 px |
| **Confirm / reject** | Buttons say **Confirm payment for INV-00012** and **Reject payment for INV-00012** (screen readers also hear "from Ana Sample"); the reason field is "Reason for rejecting INV-00012". Both still open a confirmation dialog first, whose title and submit button name the invoice ("Confirm ₱1,234.50 from Ana Sample for INV-00012?" → **Confirm payment for INV-00012**). Escape or Cancel returns focus to the button that opened it |
| **Waive** | The button says **Waive INV-00034** and now opens a **confirmation dialog** ("Waive invoice INV-00034?" with who no longer pays what, that the period counts as covered and that it cannot be undone) that also takes the reason. **Waive INV-00034** in the dialog submits; an empty reason keeps the dialog open with the error under the field; a server error shows in the dialog |
| **Proof upload (member)** | Two pickers in a "Proof of payment" group: **Choose screenshot or file** (gallery / files; phones also offer the camera there) and, on touch screens (`pointer: coarse`), **Take a photo**, which opens the back camera (`capture="environment"`, JPG/PNG). The chosen file is **previewed before sending**: an image thumbnail (or a PDF icon), file name, type and size, and **Remove**. Focus moves to the preview; a file over 5 MB or of another type is flagged at once and the send button is disabled. A new choice clears the server's old file message. The camera photo is moved into the `proof` input (`DataTransfer`); browsers that cannot do that send it as `proof_camera`, and the server action takes the first non-empty one (`pickProofFile()`). The server still checks size and the real type from the bytes. The send button names the invoice: **Send proof for INV-00056** |
| **Wording** | "open" became "unpaid" in member-facing text ("Your invoice stays unpaid until the treasurer confirms the payment", empty state "No unpaid invoices"); a rejected proof reads "Rejected: your proof sent … was not accepted. Reason: “…”."; the queue explains when an invoice is "already paid, waived or cancelled"; `/admin/payments` columns are "Waiting for review" and "Unpaid invoices"; receipt links name the invoice for screen readers |
| **Receipt PDF** | The PDF catalog now declares `/Lang (en-PH)` and `/DisplayDocTitle true`, so viewers and screen readers show the title "Receipt OR-00021" and read it in English |

### How the pages were checked

axe-core 4 (WCAG 2.0/2.1/2.2 A and AA plus best practices) ran with Playwright against a production build (`npm run build && next start`) on the **local Supabase stack** (`npm run db:start`), with data created through the UI: a new org with a ₱1,234.50 yearly level, an approved applicant, three invoices, proofs as PNG and PDF, one confirmed, one rejected, one waived, and a platform admin. All names and emails were invented (`@example.com`). axe-core is MPL-2.0, so it ran from outside the repo and is not a dependency.

Each of these was scanned at **375 px** (the member on a phone context with touch) and **1440 px**, 44 scans in all:

- member `/invoices`: open invoice with the form, form errors, proof preview (image and PDF), waiting for review, rejected with reason plus "Paid and waived";
- `/memberships/<id>/invoices`;
- `/o/<slug>/invoices`: empty, list, waive dialog with an error, waived notice, paid + waived + unpaid rows, platform admin read-only;
- `/o/<slug>/payments`: empty, pending image proof, pending PDF proof, confirm dialog, reject without reason, reject dialog, confirmed notice with the reviewed table, rejected notice, platform admin read-only;
- `/admin/payments`.

Result: **no violations of any impact** (so none critical or serious) and no horizontal scrolling. The run also checked that Escape on the confirm dialog returns focus to its button, that focus moves to the proof preview, and that the downloaded receipt PDF has `/Lang (en-PH)` and `₱1,234.50`. The receipt itself is a PDF download, not an HTML page, so axe does not apply to it; its links were checked on the pages above. `e2e/dues-payments.spec.ts` was updated for the new labels and checks the preview.

Not checked on a real phone: the camera button was verified in a mobile browser emulation (`pointer: coarse` shows it), but the camera itself opening needs a physical device.

### Tests

| File | What it proves |
|---|---|
| `src/lib/domain/dues-polish.test.ts` | The plain status words, ₱ amounts with 2 decimals, `pickProofFile()` (main picker first, camera fallback, empty and non-file fields), `proofPreviewKind()` (JPG/PNG/PDF by type or extension; WebP, HEIC and text refused) and `formatFileSize()` |
| `src/components/dues/dues-components.test.tsx` | Badges show the plain words with an `aria-hidden` icon; `Amount` is `₱1,234.50`, tabular and unwrapped |
| `src/app/(app)/o/[slug]/payments/dues-forms.test.tsx` | Confirm, reject and waive buttons name the invoice (and member) and are `type="button"` that open a dialog; the reason label names the invoice; the proof form has the gallery/files input (JPG/PNG/PDF), the camera input (`capture="environment"`, touch screens only) and a send button naming the invoice |
| `src/app/(app)/invoices/actions.test.ts` (added case) | A photo sent as `proof_camera` is uploaded like one from the main picker |

## Stretch (MEM-06-5)

Partial payments and a payments report with CSV export.

### Screens

- **`/o/[slug]/payments/report`** ("Payments report" link on the Payments page; owners, admins, treasurers and platform admins, others get 403): pick a period with **From** and **To** dates (default: this calendar year, Manila; at most 5 years) and **Show report**. Three totals in ₱: **Collected**, **Outstanding** and **Waived**, plus the number of invoices and the amount invoiced (cancelled invoices are listed but not counted). Below, one row per invoice (a table from `md`, cards on phones): invoice, member, period, status, amount, collected, outstanding, waived; the first 200 are listed and the totals and CSV always cover all of them. Empty state, field errors for bad dates (the totals then show this year), `loading.tsx`, `error.tsx`. The period is in the URL (`?from=2026-01-01&to=2026-12-31`), so a report can be bookmarked.
- **`/o/[slug]/payments/report/csv?from=…&to=…`** (**Download CSV**): the same rows and totals as the screen. Header row, one row per invoice, then a `Total` row. Amounts in pesos with 2 decimals (`1250.50`), dates as `YYYY-MM-DD`, UTF-8 with BOM and CRLF line ends, file name `payments-report-<slug>-<from>-to-<to>.csv`. Cells that a spreadsheet would run as a formula (`=`, `+`, `-`, `@`) start with an apostrophe. A bad period answers 400.
- **`/invoices`** (member): the proof form has **Amount you paid (₱)**, filled in with the balance; a smaller amount is a partial payment. A partly paid invoice shows **Invoice amount**, **Amount paid** and **Balance**, the balance as the big number ("left to pay"), and each confirmed payment with its receipt PDF. The waiting-for-review notice names the amount sent.
- **`/o/[slug]/payments`**: each proof shows the invoice amount, **Already paid** (when there is a confirmed payment) and the **Balance**, with a **Partial payment** badge (and "After confirming, ₱700.00 is still to be paid on INV-…") or **More than the balance** (cannot be confirmed; reject it). The confirm dialog for a partial payment says that a receipt is issued and the invoice **stays unpaid with a balance of ₱…**; the notice after confirming says "confirmed as a partial payment".
- **`/o/[slug]/invoices`**: a partly paid invoice shows **Paid** and **Balance** under the amount, and every receipt of the invoice is linked. Waiving a partly paid invoice waives the balance (the dialog names the balance).

### Rules

- **Balance** = invoice amount − the sum of its **confirmed** payments (centavos; `invoiceBalance()`).
- **Paying in parts**: a member chooses an amount from ₱0.01 up to the balance (empty = the whole balance). More than the balance is refused on the form (`parsePaymentAmount()`), in the server action before the file is uploaded, by `submit_payment()` and by a trigger on every new pending payment (officer-recorded ones too). Still one proof waiting per invoice at a time.
- **Confirming**: refused when the payment is more than the balance (`amount_exceeds_balance`). Otherwise the payment is confirmed and gets its **own receipt** (`OR-` + next number). If a balance remains, the invoice **stays open** and the membership is not changed. When the confirmed payments reach the invoice amount, the invoice becomes **paid** and the member is activated / extended **once** (only that last confirmation calls `apply_invoice_to_membership()`). The `payment.confirmed` email carries `paid_centavos`, `balance_centavos` and `invoice_status`.
- **Invoices with confirmed payments** cannot be voided (waive the balance instead) and their amount cannot go below what was paid.
- **Report** (`paymentsReportAmounts()` in `src/lib/domain/payments-report.ts`), per invoice of the period (by period start, or due date when it has none):

  | Status | Collected | Outstanding | Waived |
  |---|---|---|---|
  | Paid | invoice amount | 0 | 0 |
  | Unpaid (open) | confirmed payments | amount − paid | 0 |
  | Waived | confirmed payments before the waiver | 0 | amount − paid |
  | Cancelled (void) | 0 | 0 | 0 |

  So collected + outstanding + waived = the invoiced amount. The screen and the CSV use the same rows and `paymentsReportTotals()`.

Server action: `submitPaymentProof` (`src/app/(app)/invoices/actions.ts`) reads `amount`. Loaders: `src/lib/payments-report.ts` (`getPaymentsReport()`, reads every page of the RPC so large periods are never cut off), plus paid/balance in `getMyOpenInvoiceGroups()`, `getOrgInvoices()` and `getPaymentQueue()`.

### Database

Migration `20261211021532_dues_payments_stretch.sql`:

| Change | Purpose |
|---|---|
| `invoice_paid_centavos(org, invoice)` | Internal (no grants). Sum of the confirmed payments |
| Trigger `payments_guard_balance` | Before insert: a pending payment above the balance is refused (22023 `amount_exceeds_balance`, details = balance) |
| Trigger `invoices_guard_partial` | API users: no void with confirmed payments (55000 `invoice_has_payments`), no amount below what was paid (22023 `amount_below_paid`) |
| `submit_payment(invoice, method, reference_no, proof_path, amount_centavos default null)` | Replaces the 4-argument version. Amount defaults to the balance; 22023 `invalid_amount` below 1 centavo, 22023 `amount_exceeds_balance` above the balance. Returns also `amount_centavos`, `balance_centavos` |
| `confirm_payment(payment)` | As before plus the balance check; paid only when the balance reaches 0. Returns also `invoice_status`, `paid_centavos`, `balance_centavos` |
| `payments_report(org, from_date, to_date)` | SECURITY INVOKER (RLS applies) and checks finance officer or platform admin (42501); 22023 `invalid_period` for an end before the start or more than 5 years. One row per invoice with member name/number, status, amount, `paid_centavos`, period and due date |

No new table, so no new RLS policies.

### Tests

| File | What it proves |
|---|---|
| `supabase/tests/dues_payments_stretch.test.sql` (34 checks) | Over-balance and zero amounts refused; a ₱300 partial confirmed keeps a ₱1,000 invoice open with paid 30000 / balance 70000, a receipt and an email with the balance, and leaves the expiry alone; the next payment defaults to the balance and cannot exceed it; the last payment marks it paid with two receipts and extends to the period end; officer-recorded payments above the balance refused; a lapsed member stays lapsed after a partial payment and becomes active after the last one with exactly one status-history row; confirm refuses a payment above the balance; partly paid invoices cannot be voided or lowered below the paid amount; the balance can be waived; `payments_report()` rows and paid amounts, period filter, bad periods, and who may call it (treasurer, platform admin yes; member, other org's admin, anon no) |
| `src/lib/domain/partial-payments.test.ts` | Balances in integer centavos (only confirmed payments count, no floating-point drift, never negative), `confirmOutcome()` (partial / paid / exceeds by one centavo), `parsePaymentAmount()`, database errors mapped to the amount field and the officer message |
| `src/lib/domain/payments-report.test.ts` | Collected / outstanding / waived per status, totals in centavos (parts add up to the invoiced amount), the CSV (header, one row per invoice, Total row equal to the screen totals, quoting, formula defusing, pesos format, file name) and the period parsing (default year, bad dates, end before start, 5-year limit) |
| `src/lib/payments-report.test.ts` | The loader asks for the org and period and reads every page (1,005 invoices → two requests, totals over all) |
| `src/app/(app)/o/[slug]/payments/report/csv/route.test.ts` | CSV for owner, admin, treasurer and platform admin with the right headers and totals; 403 for members, 404 for another slug, sign-in required, 400 for a bad period |
| `src/app/(app)/invoices/actions.test.ts` (added cases) | The typed amount is sent in centavos, empty = balance, over-balance / zero / text refused before uploading, the database refusal shown on the amount field |
| `e2e/dues-payments-stretch.spec.ts` (Playwright, local stack) | A member pays ₱1,000 in two parts through the UI: ₱300 confirmed → paid ₱300 / balance ₱700, still pending payment, report ₱300 collected / ₱700 outstanding, CSV with the same totals; ₱700.01 refused; ₱700 confirmed → paid, member active, report ₱1,000 collected |

Run: `npm test`, `bash supabase/tests/run.sh dues_payments_stretch`, `npm run test:e2e -- e2e/dues-payments-stretch.spec.ts`.

### Accessibility check

axe-core 4.14 (WCAG 2.0/2.1/2.2 A and AA plus best practices) ran with Playwright against a production build on the local Supabase stack, inside the e2e flow above (invented `@example.com` users), at **375 px and 1440 px**: member `/invoices` with the amount field, the amount-over-balance error and the **partial-payment invoice view**; the payments queue with a partial payment, the partial and final confirm dialogs and the partial-confirm notice; officer invoices with paid/balance; the **payments report** with data, empty, with a period error, and after full payment. 24 scans: **no violations of any impact** and no horizontal scrolling. axe-core is MPL-2.0, so it ran from outside the repo and is not a dependency.

### Not in this stage

The member portal's "Total due" (`/memberships/[id]/invoices`, MEM-08) still adds up invoice amounts, not balances. Officers cannot record a payment amount from a screen (cash recording is still a future screen).
