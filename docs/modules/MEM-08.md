# MEM-08 Member portal & card

## Stage 1: Core (MEM-08-1)

### Screens

- **`/` member dashboard** (signed-in members; platform admins are sent to `/admin`). Shows the profile photo (or initials), display name, email and phone, plus an **Edit profile** button. Under "Your memberships", one card per membership linked to the account (`members.profile_id` = the user):
  - status badge, level, "Valid until" date with a countdown ("12 days left", "Expires today", "Expired 3 days ago"; lifetime levels show "No end date"),
  - **open dues**: total of the member's `open` invoices in ₱ with 2 decimals (`formatPhp`), and how many,
  - quick actions: **View open invoices** (`/memberships/[memberId]/invoices`), **Edit profile** (`/profile`) and **Membership details** (`/memberships/[memberId]`).
  - No linked membership: an empty state explaining how memberships are linked (account claim, MEM-02).
- **`/memberships/[memberId]`**: the same summary for one membership, plus name on record, member number and member since.
- **`/memberships/[memberId]/invoices`**: the membership's open invoices (number, period, amount in ₱, due date) and the total due. Paying and uploading proof is MEM-06 (`/invoices`).
- **`/profile`**: edit display name and phone; upload, replace or remove a profile photo (JPG, PNG or WebP, up to 2 MB). Members without a linked membership can edit their details but not upload a photo (there is no member folder to store it in).

### Rules

- **Only your own data.** `src/lib/member-portal.ts` loads members by id **and** `profile_id = auth user`, not only through RLS (officers can read every member of their org through RLS). A malformed id, an unknown id and anyone else's member id all show the 404 page.
- **Server-side validation** (`parseProfile` in `src/lib/domain/member-portal.ts`, zod): display name 1 to 100 characters after trimming, no control characters; phone optional, digits/spaces/brackets/dashes with an optional leading `+`, 7 to 15 digits (`abc` is rejected). The DB check `profiles_phone_format` is the backstop.
- **Photo upload** (`updateProfilePhoto`): the file type is read from the bytes (`sniffImageType`), not from the name or browser type. The object is written to bucket `member-photos` at `<org_id>/<member_id>/<uuid>.<ext>` of the caller's oldest member row; form fields can never choose the folder. The previous photo is deleted after the profile points at the new one, and a new upload is deleted again if saving the path fails. The dashboard shows it through a 1-hour signed URL.
- **Dashboard summary** (`buildDashboardSummary`): open dues = sum of `open` invoices only (paid, waived and void are not owed), in integer centavos; days until expiry are whole calendar days from today **in Manila**.

### Database

Migration `20261210164216_member_portal_profile.sql` (no new tables) adds trigger `profiles_guard_write` on `membership.profiles` for API users (anon/authenticated; server code with the service role and SECURITY DEFINER functions are not restricted):

- `id`, `email` and `created_at` cannot be changed by the user (RLS `profiles_update_own` allowed every column);
- `photo_path` must be null or `<org_id>/<member_id>/<file>` where the member row is the caller's own row in that org (`is_my_member_in_org`);
- `display_name` is stored trimmed, a blank name as null.

The dashboard reads use the existing RLS: own `members` row, own `invoices` (`is_my_member`), levels of orgs you belong to, and the `member-photos` storage policies.

### SQL tests

- `member_portal.test.sql`: a member reads only their own member row and invoices (another member's id returns nothing, in the same org and another org), the open dues sum, profile edits (name trimmed, `abc` phone rejected, email and created_at locked, another profile untouched), and photo paths (own folder accepted; another member's folder, another org's folder, extra segments and malformed paths rejected).

### Unit tests

- `src/lib/domain/member-portal.test.ts`: open dues total, days until expiry (Manila today, year ends, leap years), expiry text, the whole dashboard summary, profile validation and photo checks.
- `src/app/(app)/profile/actions.test.ts`: profile and photo server actions (bad phone rejected before any write, the folder comes from the session, fake images refused, cleanup on failure).
- `src/lib/member-portal.test.ts`: loaders filter on the caller's profile id, so another member's id is not found.

## Stage 2: Complete (MEM-08-2)

### Screens

- **`/card` membership card** (signed-in members): one card per linked membership with the org name, logo and brand colour, member name, member number, level, "Valid until" date and a QR code. Lapsed and suspended cards say so. **Download PNG** saves a 1712 x 1080 px PNG.
  - Pending payment: a message ("Your card is on its way") and a link to the open invoices, instead of a card. Applicants, rejected or archived memberships and members without a number also get a message.
  - No linked membership: empty state. Loading skeleton (`card/loading.tsx`) and error state with retry (`card/error.tsx`).
  - The dashboard's membership cards have a **Membership card** quick action (only when a card exists).
- **`/o/[slug]/verify/[memberNo]`** (public, no sign-in, `noindex`): org banner plus the member's **name, level and Active or Lapsed**. Nothing else: no email, phone, expiry or payment data. Unknown club, unknown number or a member without a card shows **"No member found"** (`not-found.tsx`). It has its own loading and error states.
- `/verify/[memberNo]` (old path without a club) no longer looks anything up. It tells visitors to scan the card's QR code.
- Loading and error states for the dashboard (`(app)/(dashboard)/loading.tsx` and `error.tsx`; the route group keeps them off every other page) and `/memberships/[memberId]`.

### Rules

- **Card = one SVG** (`buildCardSvg` in `src/lib/domain/membership-card.ts`). The page shows that SVG as an image and **Download PNG** draws the same SVG onto a canvas at 2x, so the PNG matches the screen. The SVG is self-contained: the org logo is embedded as a `data:` URI read from `org-logos` and checked by its bytes (`getLogoDataUri`). Every text value is XML-escaped and only `data:image/(png|jpeg|webp)` logos are embedded. Fonts are Arial/Helvetica/sans-serif.
- **QR code** (`qrcode-generator`, MIT, error correction M) encodes the absolute URL `<site>/o/<slug>/verify/<member no>`. The site is `NEXT_PUBLIC_SITE_URL`, or this request's host when that is unset.
- **Who gets a card** (`cardAvailability`): active, grace, lapsed and suspended members with a member number.
- **Verify standing:** active and grace are **Active**; lapsed and suspended are **Lapsed**. Applied, pending payment, rejected and archived are not found.

### Database

Migration `20261210174321_member_verify.sql` (no new tables) adds `membership.verify_member(org_slug, member_number)`: SECURITY DEFINER, `search_path = ''`, executable by anon. It returns at most one row `(full_name, level_name, standing)` for that org only, matching the member number ignoring case and spaces. Anon still has no access to `members`.

### SQL tests

- `member_verify.test.sql`: anon gets active/lapsed for each status, nothing for archived, pending payment, applicants, unknown or another org's numbers, wildcards and over-long input. The result has only the three columns, and anon still cannot read `members` or `invoices`.

### Unit tests

- `src/lib/domain/membership-card.test.ts`: who gets a card (pending payment sees a message), verify links and member number validation, the QR code **decoded back** (with `jsqr`, dev only) to the verify URL, card SVG contents, escaping and logo checks.
- `src/lib/membership-card.test.ts`: the verify lookup sends only validated input and keeps only name, level and standing; logo embedding; cards vs messages.
- `src/lib/routes.test.ts`: `/o/<slug>/verify/<member no>` is public, nothing else under it.

## Stage 3: Test (MEM-08-3)

### Fix: verify page rate limit

Member numbers are sequential, so the verify page could be used to list an org's members one number at a time. It is now **limited per visitor IP: 30 lookups per 10 minutes**. The 31st lookup shows **"Too many checks"** (no member data) until the window ends.

- Migration `20261210180512_verify_rate_limit.sql` replaces `verify_member(org_slug, member_number)` with `verify_member(org_slug, member_number, client_key)` and drops the old signature. Each call counts in the new table **`membership.verify_rate_limits`** `(key_hash, window_start, hits)`. Over the limit, the call raises `VR001`.
- That table is platform level (the limit is per visitor across all orgs, so it has no `org_id`). RLS is on, there are no policies and API roles have no grants, so only `verify_member()` reads or writes it. Rows older than an hour are deleted on every lookup.
- `client_key` is the hex SHA-256 of the visitor's IP (`src/lib/verify-rate-limit.ts`). The IP comes from Netlify's `x-nf-client-connection-ip`, then the first `x-forwarded-for` entry, then `x-real-ip`. **Raw IPs are never sent to or stored in the database.**
- **Known gap (bug issue #78, MEM-B03):** the anon key is public, so someone calling the RPC directly instead of using the page can send a new client key on every call. Closing that needs a server-only credential for the lookup.

### Small fix

- The card's red label and the verify page now share one rule, `verifyStanding()` in `src/lib/domain/membership-card.ts`: **Active** for active and grace, **Lapsed** for every other status. The label reads SUSPENDED only for suspended members and LAPSED otherwise.

### Security check of this module

- **Authorization:**
  - Every page (`/`, `/profile`, `/card`, `/memberships/[memberId]`, `.../invoices`) and both profile actions call `requireUser()`.
  - The loaders filter on `profile_id = user` as well as RLS, so officers get only their own cards and memberships here.
  - The verify page is public by design and goes through `verify_member()` only.
- **Validation on the server:**
  - The profile action parses `display_name` and `phone` with zod and writes only those two columns. Email, status, level, member number and expiry date in the form are ignored, and the members guard trigger refuses them anyway.
  - Photos are checked by their bytes (JPG, PNG or WebP only) and must be 2 MB or less. They go to the private `member-photos` bucket in the caller's own folder.
  - On the verify page, the slug, member number and client key are validated before any lookup.
- **Errors:** the user only ever sees generic messages; database error text never reaches the page or the action result.

### SQL tests

- `member_portal_access.test.sql` (new, 54 checks):
  - A member reads only their own member row, profile, status history and photo. Other members of the same org and another org's rows and photos return nothing, and so do another org's officers.
  - Uploads go only to the member's own folder, and anon reads no photos.
  - `member-photos` is private, 2 MB, JPG/PNG/WebP only.
  - A member cannot change their email, status, level, member number or expiry date.
  - Verify returns only the three columns, finds an Org B number under Org A's slug as not found, and the old two-argument function is gone.
  - Anon cannot read `members`, `profiles` or `verify_rate_limits`.
  - Rate limit: 30 lookups are answered and the 31st is refused, across orgs, while another client is still answered. Malformed keys are refused and old counters are cleaned up.
- `member_verify.test.sql` (MEM-08-2) now passes a fresh client key on each call.

### Unit tests

- `src/lib/domain/membership-card.test.ts`: `verifyStanding()` for every member status, and the card label agrees with it.
- `src/lib/verify-rate-limit.test.ts`: which IP header is used, junk values are ignored, and the key format (never contains the IP).
- `src/lib/membership-card.test.ts`: the client key is sent, VR001 becomes a rate-limit error, and a malformed key is never sent.
- `src/app/(public)/o/[slug]/verify/[memberNo]/page.test.tsx`:
  - It shows only name, level and Active/Lapsed, even if the lookup returned more.
  - An Org B number under Org A shows not found.
  - It sends the hashed IP only.
  - The 31st lookup shows "Too many checks" while another IP is still answered.
  - Failures don't show their details.
- `src/app/(app)/profile/actions.test.ts`:
  - Forbidden fields are ignored.
  - Over-long names are refused.
  - Database error text is never shown.
  - WebP and exactly 2 MB are accepted; GIF and SVG are refused.
  - Uploads go to `member-photos` only.

### End-to-end test

`e2e/member-card.spec.ts` (`npm run test:e2e`, needs the local stack):
1. An owner creates an org and level, the member applies and is approved, and the owner marks them active.
2. The member signs in and downloads the card PNG (checked to be 1712×1080).
3. The test reads the QR code from that PNG.
4. A signed-out visitor opens the verify URL from the QR code and sees **Active**, the name and the level, with no email or expiry date.

## Stage 4: Polish (MEM-08-4)

A UX and accessibility pass over the dashboard, profile, card, membership, invoices and verify pages at 375 px and 1440 px. No database changes.

### Changes

- **Brand colour contrast** (`readableTextColor` in `src/lib/domain/organization-settings.ts`, shared with the org banner and branding page): it now uses the WCAG contrast ratio and returns white only when white reaches 4.5:1, else near-black (`#111111`), else black. The old brightness cut-off put white on mid tones such as `#3b82f6` (3.7:1). New helpers `contrastRatio()` and `MIN_TEXT_CONTRAST`.
- **Card** (`buildCardSvg`): no faded text (the "MEMBERSHIP CARD" line was 85 % opacity); labels are 20 units and no value goes below 18 (7 px when the card is 343 px wide on a phone). The level has its own full-width row (up to 34 characters), and LAPSED/SUSPENDED sits under the "Valid until" date.
- **Card alt text** (`cardAltText`): org, member name and number, level, valid-until date, status and the verify URL the QR code opens. The card page adds **Open verify page** (new tab, announced as such), a sentence saying what the QR code shows, and a screen-reader message when the PNG is saved.
- **Verify page**: status is a badge with text and an icon (check for Active, warning for Lapsed) plus a plain sentence (`VERIFY_STANDING_DESCRIPTIONS`); the heading icon is neutral so it no longer suggests a result.
- **Profile**: after a submit, focus goes to the first field with an error or to the "saved" message (the form re-mounts, which used to drop focus to the page). "Display name (required)" says so in text. Photo upload and remove are separate forms with icons; the photo field is focused when the file is refused.
- **Dashboard and membership pages**: 44 px tall actions on phones (`h-11 sm:h-9`); the invoices, card and details links are described by the org name (`aria-describedby`), so several memberships are distinguishable. Back links say "Back to dashboard" / "Back to membership"; the old org-name link overflowed a 375 px screen.
- **Membership not found** (`memberships/[memberId]/not-found.tsx`): the root 404 page has its own `<main>`, which nested a second main landmark inside the app shell. This page has none.

### How the pages were checked

axe-core (WCAG 2.0/2.1/2.2 A and AA plus best practices) was run with Playwright against a production build (`npm run build && next start`) that talked to a small fake Supabase server with invented data (`@example.com`), at 375 px and 1440 px: dashboard, profile, card, membership, open invoices, membership not found, and verify (active, lapsed, unknown). Result: no violations of any impact, and no horizontal scrolling at 375 px. axe-core is MPL-2.0, so it was run from outside the repo and is not a dependency. A keyboard-only run of `/profile` checked the tab order, error focus, save focus, and choosing and uploading a photo with Space and Enter.

### Unit tests

- `src/lib/domain/organization-settings.test.ts`: contrast ratios, and every brand colour on a grid of RGB values gets text with at least 4.5:1.
- `src/lib/domain/membership-card.test.ts`: every card text has 4.5:1 against its background for 10 brand colours, active and lapsed, at full opacity; smallest sizes with long values; details stay clear of the QR code; alt text lists every value.
- `src/app/(public)/o/[slug]/verify/[memberNo]/page.test.tsx`: Active and Lapsed are shown as text with an icon and a sentence.
- `src/app/(app)/profile/forms.test.tsx`, `src/app/(app)/card/card-view.test.tsx`, `src/components/member-portal/membership-summary.test.tsx`, `src/app/(app)/memberships/[memberId]/not-found.test.tsx`: labelled controls, separate remove form, button types, the verify link, `aria-describedby` on actions, touch target classes, no nested `<main>`.

## Stage 5: Stretch (MEM-08-5): opt-in member directory

### Screens

- **Organization settings** `/o/<slug>/settings` → **Member directory** (owners and admins): one checkbox, "Turn on the member directory". It is **off by default** (`settings.directory_enabled`). Saving writes an audit entry (`organization.update_directory`).
- **Portal directory** `/memberships/<id>/directory` (signed in; the membership must be the caller's own, else 404):
  - search by name; filter by level or batch;
  - 24 per page, Previous/Next links that keep the search;
  - a line saying whether you are listed, and a link to your settings.
  - If the org has it off: "The directory is turned off". Members not in good standing: "For members in good standing".
  - The dashboard and membership page show a **Member directory** button only when the org has it on and the member is active or in grace.
- **Directory settings** `/memberships/<id>/directory/settings` (also linked per club from `/profile`):
  - a "List me in the … member directory" checkbox;
  - a fieldset of checkboxes for the details to show. Email and phone are labelled "Members only".
  - After saving, focus moves to the result message. Choices can be saved while the directory is off.
- **Public directory** `/o/<slug>/directory` (no sign-in, `noindex`): org banner, the same search and filters, no email or phone. Unknown clubs and clubs with the directory off show "No public directory" (`not-found.tsx`, no nested `<main>`). `/directory` lists the clubs with a directory, linking to each.

### Rules

- A member appears only when **all** of these hold: the org has the directory on, the member opted in (`members.directory_opt_in`), and their status is active or grace. Their name is always shown.
- Every other value is shown only when the member ticked it (`members.directory_fields`): `level`, `batch`, `member_no`, `member_since`, `email`, `phone`, `custom:<custom_fields.id>`.
  - Custom fields are offered only while marked `show_in_directory`, and never file fields.
  - Email and phone (from the member's profile) are shown in the portal only, never on the public page. The loader drops them too, as a second line of defence.
- **Filters never reveal hidden values:** a level or batch filter matches only members who show that value. The filter options list only levels and batches someone shows.
- Search matches part of the name, ignoring case. `%` and `_` are literal. The search text is capped at 100 characters and the batch at 50. Bad `level` or `page` values fall back to "all" and page 1 (`parseDirectoryQuery`).
- Opting out takes effect on the next page load: every page reads the database fresh.
- The settings action checks the session and that the membership is the caller's own. It accepts only field keys offered to that org (an unknown or hidden key is refused) and updates with `profile_id = user`. The officer action answers 403 to anyone but owners and admins before reading anything.

### Database

Migration `20261210184611_member_directory.sql` (no new tables):

- `members.directory_fields text[] not null default '{}'`, with check `members_directory_fields_known`: known keys only, at most 40 (`membership.is_directory_field_list()`). Partial index `members_org_directory_idx (org_id, lower(full_name)) where directory_opt_in`.
- `members_guard_update` (replaced) now treats `directory_fields` like `directory_opt_in`: only the member themself or an owner/admin may change it. A treasurer may not.
- `membership.directory_page(org, search, level, batch, include_contact, page)`: SECURITY DEFINER, `search_path = ''`, **no API role may execute it**. It returns `{total, page, page_size, entries, levels, batches}`.
- `membership.member_directory(org_id, search, level_id, batch, page)` for `authenticated`. Callers must be officers, platform admins or members of that org in good standing (else 42501). It returns null when the directory is off.
- `membership.public_directory(org_slug, search, level_id, batch, page)` for `anon`: the same, without email and phone. It returns null when the org is unknown or has it off.
- RLS on `members` is unchanged: a member still reads only their own row.

### SQL tests

`member_directory.test.sql` (52 checks):
- **Settings:**
  - Off by default.
  - A member cannot turn the directory on; the owner can.
  - Turning it off hides both pages.
- **Who appears:**
  - Only opted-in members in good standing of the same org appear, each with exactly the chosen values.
  - A shirt-size field that is not a directory field, and a file field, stay hidden.
  - Email and phone never appear on the public page.
- **Search and filters:**
  - Search is case-insensitive; `%` and `_` are literal.
  - A level or batch filter does not reveal a hidden level or batch.
  - **168 search, filter and page combinations** on both functions (and as the owner) never mention the member who did not opt in, or their email or level.
- **Opt-in and opt-out:** a member opts in, then opts out and is gone on the next call.
- **Field keys:** unknown keys and malformed custom keys are refused.
- **Who may change choices or call the functions:**
  - A member cannot opt another member in.
  - A treasurer cannot change a member's opt-in or fields.
  - Anon cannot call `member_directory` or `directory_page`.
  - A member cannot open another org's directory.
  - A suspended member cannot open the directory.
  - An officer without a member row can.

### Unit tests

- `src/lib/domain/member-directory.test.ts`:
  - which fields are offered (no file fields; email and phone members-only);
  - the key check;
  - choice parsing (unknown, hidden and other-org keys refused);
  - query parsing (lenient, capped, control characters stripped);
  - links that keep filters;
  - result parsing (public drops contact details);
  - the summary text.
- `src/lib/member-directory.test.ts`:
  - no database call when the directory is off or the member is not in good standing;
  - the org comes from the caller's own membership;
  - 42501 means "not in good standing" and null means off;
  - database errors are hidden;
  - the public loader strips email and phone;
  - settings are read with `profile_id = user`.
- `src/app/(app)/memberships/[memberId]/directory/settings/actions.test.ts`:
  - opting in and out;
  - extra form fields are ignored;
  - unknown and hidden keys are refused;
  - another member's id is refused;
  - signed-out callers go to sign-in;
  - failures show generic messages.
- `src/app/(app)/o/[slug]/settings/directory-actions.test.ts`:
  - owners and admins can save; other settings are kept, and an audit entry is written;
  - turning it off works;
  - treasurers, members, platform admins and outsiders get 403 before any database call.
- **Component tests:**
  - `directory.test.tsx`: chosen details only, mail and phone links, no contact details on the public page, pagination, empty states, labelled search and filters.
  - `directory-settings-form.test.tsx`: labelled checkboxes, the fieldset legend, "Members only".
  - `membership-summary.test.tsx`: the directory button appears only when the org has it on and the member is in good standing.
  - `o/[slug]/directory/not-found.test.tsx`.
  - `routes.test.ts`: `/o/<slug>/directory` is public; the portal directory and its settings are not.

### How the pages were checked

axe-core (WCAG 2.0/2.1/2.2 A and AA plus best practices) ran with Playwright against a production build, connected to the fake Supabase server from MEM-08-4. I extended the fake with directory data (28 invented `@example.com` members) and an owner who had passed 2FA.

Pages checked at 375 px and 1440 px:
- portal directory: plain, filtered, and with no results;
- directory off / not in good standing;
- directory settings;
- dashboard, profile, card and membership;
- organization settings;
- `/directory`, the public directory (pages 1 and 2) and the public "No public directory" page;
- verify.

Result: no violations of any impact, and no horizontal scrolling.

I also ran a keyboard-only pass of directory settings:
- Tab reaches the opt-in checkbox and then each field checkbox (each with its label).
- Space toggles them, and Enter on "Save directory settings" saves.
- Focus then moves to "Saved. You are not listed in the directory."
- The directory page then says "You are not listed" on the next load.

### Not in this stage

The custom fields builder (MEM-04) has no "show in directory" switch yet. Which custom fields can be offered is set by `custom_fields.show_in_directory`, which the seed sets.
