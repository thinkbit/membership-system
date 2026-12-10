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
