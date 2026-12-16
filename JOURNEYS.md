# Membership System: key user journeys

Six end-to-end journeys that cross module boundaries. Use them for demo rehearsal, exploratory testing and Playwright specs. All people, emails and payment references are fake (`@example.com`), per RA 10173.

Fake cast used below:

- Owner: Ana Reyes (`ana.owner@example.com`), founder of "Batch 2010 Alumni Club" (slug `batch-2010-alumni`)
- Treasurer: Ben Cruz (`ben.treasurer@example.com`)
- Member: Carla Santos (`carla.member@example.com`)
- Platform admin: a ThinkBIT support account (read-only)

---

## 1. Club owner sets up the org, branding and levels

Modules: MEM-02, MEM-01, MEM-03, MEM-09

1. Ana opens `/login`, enters her email and the 6-digit code.
   Expected: she is signed in and a profile exists for her.
2. She starts "Create organization", enters "Batch 2010 Alumni Club" and slug `batch-2010-alumni`.
   Expected: she lands on `/o/batch-2010-alumni` and is the owner.
3. In the setup wizard she uploads a logo, picks a brand colour, chooses a calendar membership year and 30 grace days.
   Expected: the header shows the logo and colour.
4. She invites Ben as treasurer.
   Expected: one queued invite appears in the outbox viewer; no real email is sent.
5. As an officer, Ana is asked to set up authenticator-app 2FA and completes it.
   Expected: officer pages open only after 2FA.
6. She creates two levels: "Regular" at ₱1,200.00 per year (auto-approve) and "Lifetime" at ₱10,000.00 (review).
   Expected: the list shows both amounts with 2 decimals.
7. She reorders the levels so "Regular" is first and adds descriptions.
8. She opens the public page `/o/batch-2010-alumni` in a private window.
   Expected: org name, logo and a join link show; both levels appear on the join page in the chosen order.
9. Ben signs in with his invited email.
   Expected: he sees the org in his switcher as treasurer and cannot open settings or levels editing.

Playwright: `e2e/org-setup-and-levels.spec.ts`

---

## 2. Member joins from a phone and is approved

Modules: MEM-04, MEM-03, MEM-05, MEM-06, MEM-09, MEM-02

1. On a 375 px phone, Carla opens `/o/batch-2010-alumni/join` without signing in.
   Expected: active levels show with dues in ₱.
2. She picks "Lifetime", fills in her name and email, and submits without ticking the privacy notice.
   Expected: a field error on the checkbox; nothing is saved.
3. She ticks the privacy notice and submits.
   Expected: a confirmation screen; the application is saved with her consent time.
4. Ana opens the review queue.
   Expected: Carla's application appears; Ben (treasurer) cannot open the queue.
5. Ana approves the application with a note.
   Expected: a member row with the next member number (e.g. `0001`) and status pending_payment, plus an open first invoice.
6. Ana opens the outbox viewer.
   Expected: one queued approval email to Carla.
7. Ana opens the members table and searches "Santos".
   Expected: Carla appears with her member number and Pending payment status; her detail page shows the status history.
8. Carla signs in with the email she applied with.
   Expected: her membership is linked to her account and her dashboard shows the open invoice.

Playwright: `e2e/join-and-approve.spec.ts`

---

## 3. First invoice paid by GCash, treasurer confirms, receipt issued

Modules: MEM-06, MEM-08, MEM-05, MEM-09, MEM-10

1. Carla opens her dashboard on her phone.
   Expected: status Pending payment and an open invoice with its invoice number, amount in ₱ and due date.
2. She chooses "Pay", selects GCash, enters a fake reference `GC-0000123456` and uploads a screenshot.
   Expected: a pending payment shows "Waiting for review"; the invoice stays open.
3. She tries to upload a 10 MB file or a `.exe`.
   Expected: the upload is refused with a clear message.
4. Ben opens the payments queue.
   Expected: Carla's payment shows the proof image, amount, method and reference.
5. Ben confirms the payment.
   Expected: the invoice is Paid; Carla becomes Active with an expiry date; the confirmation records Ben and the time.
6. Ben opens the receipt.
   Expected: a receipt with the org's next receipt number and a PDF showing the amount in ₱ with 2 decimals.
7. Carla refreshes her dashboard and downloads the receipt PDF.
   Expected: status Active, no open dues, and the same receipt number.
8. Another member tries to submit the same GCash reference.
   Expected: the submission is refused.
9. Ana opens the dashboard.
   Expected: dues collected this month rose by the paid amount and Active count rose by one.

Playwright: `e2e/gcash-payment-receipt.spec.ts`

---

## 4. Renewal reminder, grace period and auto-lapse, then reinstatement

Modules: MEM-07, MEM-06, MEM-09, MEM-05, MEM-08, MEM-10

Use fake dates (test clock or seeded expiry dates); the job runs in Asia/Manila time.

1. A fake member, Dan Lim, is Active with an expiry date 30 days away. The daily job runs.
   Expected: one renewal invoice with the next invoice number and one 30-day reminder in the outbox.
2. The job runs a second time on the same day.
   Expected: no extra invoice and no extra outbox row.
3. The clock moves to 7 days and then 0 days before expiry; the job runs each day.
   Expected: one 7-day and one 0-day reminder in the outbox.
4. The day after expiry, with no payment, the job runs.
   Expected: Dan is in Grace; his history shows active to grace with a reason.
5. The clock moves past the org's 30 grace days; the job runs.
   Expected: Dan is Lapsed; the public verify page for his number shows Lapsed.
6. (After MEM-07 Stretch, optional) Ana opens the renewals board.
   Expected: Dan appears under "lapsed this month"; she sends a reminder and sees "1 reminder queued".
7. Dan uploads a bank-transfer proof for the renewal invoice; Ben confirms it.
   Expected: Dan is Active again with a new expiry date; history shows lapsed to active.
8. Ana opens the dashboard.
   Expected: the new versus lapsed chart and retention rate include Dan's lapse and return.

Playwright: `e2e/renewal-grace-lapse.spec.ts`

---

## 5. Member downloads the QR card and the public verify page shows status

Modules: MEM-08, MEM-01, MEM-02

1. Carla (Active) signs in on her phone and opens "Membership card".
   Expected: the card shows the org logo and colour, her name, member number, level, expiry date and a QR code.
2. She downloads the card.
   Expected: a PNG that matches the screen and is readable on a phone.
3. In a signed-out browser, the QR code's link `/o/batch-2010-alumni/verify/0001` is opened.
   Expected: only her name, level and "Active" show; no email, phone, expiry date or payments.
4. A random member number is entered in the verify URL.
   Expected: "No member found".
5. Carla's member number is tried under another org's slug.
   Expected: "No member found".
6. The verify page is requested many times quickly from one browser.
   Expected: after the limit, a "try again later" message.
7. Carla edits her profile: a new photo and her phone number.
   Expected: the photo shows on her dashboard and card; a phone like "abc" is refused.
8. (After MEM-08 Stretch, optional) Ana turns on the directory; Carla opts in and shows only her batch.
   Expected: other members see Carla with her batch only; members who did not opt in never appear.

Playwright: `e2e/member-card-verify.spec.ts`

---

## 6. Officers view the dashboard and reports; platform admin checks across orgs

Modules: MEM-10, MEM-06, MEM-07, MEM-02, MEM-01

1. Ana opens the org dashboard.
   Expected: members by status, renewals due in 30 days, and dues collected this month and this year in ₱ with 2 decimals.
2. She checks the counts against the members table filtered by status.
   Expected: the numbers match.
3. She opens the monthly new versus lapsed chart, the retention rate and dues ageing.
   Expected: open invoices fall into 0-30, 31-60 and over-60-day buckets with ₱ totals.
4. (After MEM-06 Stretch, optional) She opens the payments report for this month.
   Expected: collected, outstanding and waived totals match the invoices.
5. (After MEM-06 Stretch, optional) She exports the report to CSV.
   Expected: the CSV totals match the screen, amounts have 2 decimals, dates are YYYY-MM-DD.
6. Ben (treasurer) opens the dashboard.
   Expected: he sees the same figures; Carla (member) opening the org dashboard is taken to her own member dashboard, with no org figures.
7. The owner of a second fake org opens their dashboard.
   Expected: none of Batch 2010 Alumni Club's members or payments are counted.
8. (After MEM-10 Stretch, optional) The platform admin opens the cross-org view.
   Expected: member and status counts per org only, with no names, emails or per-member amounts, and no edit actions.

Playwright: `e2e/officer-dashboard-reports.spec.ts`
