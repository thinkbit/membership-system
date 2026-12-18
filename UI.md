# UI.md: how every screen is built

One product, one set of patterns. Use the component named for each pattern; do not copy its
markup into a page. If a pattern does not fit, change the shared component (and this file), not
one screen.

| Pattern | Component | File |
| --- | --- | --- |
| Page wrapper and width | `Page` | `src/components/page.tsx` |
| Title, description, primary action, breadcrumbs | `PageHeader` | `src/components/page.tsx` |
| Titled block inside a page | `PageSection` | `src/components/page.tsx` |
| Pages outside the app shell (sign-in, two-step, 403, 404) | `StandalonePage` | `src/components/standalone-page.tsx` |
| Table | `Table`, `TableHeader`, `TableBody`, `TableRow`, `TableHead`, `TableCell`, `TableCaption` | `src/components/ui/table.tsx` |
| Search and filters above a list | `FilterBar` | `src/components/list.tsx` |
| Previous / next pages | `Pagination` | `src/components/list.tsx` |
| Empty list, no results, placeholder | `EmptyState` | `src/components/empty-state.tsx` |
| Loading (`loading.tsx`) | `PageSkeleton` | `src/components/loading/page-skeleton.tsx` |
| Load error (`error.tsx`) | `RouteError` | `src/components/route-error.tsx` |
| Saved / sent / warning / error message box | `Notice` | `src/components/notice.tsx` |
| Form field parts | `FieldError`, `FieldHint`, `fieldAria`, `describedBy` | `src/components/form-field.tsx` |
| Form-level error and form buttons | `FormError`, `FormActions` | `src/components/form-field.tsx` |
| Form controls | `Input`, `Textarea`, `NativeSelect`, `Label`, `Checkbox`, `Switch` | `src/components/ui/` |
| Confirm before a destructive or final action | `ConfirmDialog` | `src/components/confirm-dialog.tsx` |
| Buttons and link buttons | `Button` (`asChild` for links) | `src/components/ui/button.tsx` |
| Text links | `TextLink`, `linkClass()` | `src/components/text-link.tsx` |
| Status labels | `Badge`, `MemberStatusBadge`, dues `StatusBadge` | `src/components/ui/badge.tsx`, feature folders |
| Theme switch | `ThemeToggle` (in the app header, public header and `StandalonePage`) | `src/components/theme-toggle.tsx` |

## Page layout

```tsx
<Page width="full">
  <PageHeader
    breadcrumbs={[{ label: "Membership levels", href: `/o/${slug}/levels` }, { label: level.name }]}
    title="Edit Gold"
    description="One or two sentences: what this page is for."
    actions={<Button asChild><Link href="...">Create level</Link></Button>}
  />
  <PageSection id="archive" title="Archive level" description="...">...</PageSection>
</Page>
```

- Every page starts with `PageHeader`: one `h1`, a short description under it and the primary
  action on the right (full width under the title on phones). Secondary actions go next to it,
  at most two, `variant="outline"`.
- Child pages (create, edit, detail, report) show `breadcrumbs` back to their list. No "Back to ..."
  links.
- Sections inside a page are `PageSection` (`h2`); cards inside a section use `h3`. Never skip a
  heading level.
- Widths: `full` for tables and dashboards, `wide` for wide reading pages, `content` for card lists
  and detail pages, `form` for single-column forms, `narrow` for one-card pages.
- The organization pages add `OrgHeader` (banner + `OrgNav`) from the org layout; pages do not
  render it themselves.
- Public pages use the same `Page` + `PageHeader`; the public org page keeps its brand banner as
  the `h1` hero.

## Lists

- Rows with columns: `Table`. Give it a `label` (it is a keyboard-scrollable region on phones) and a
  `TableCaption` (screen readers only). The first cell of a row is `<TableHead scope="row">`.
  Amounts are right-aligned with `Amount`.
- Tables that do not fit a phone: render a `<ul>` of cards below `md` and the `Table` with
  `containerClassName="hidden md:block"` from `md` up (see the invoices and payments pages).
- Search and filters: `FilterBar` (a GET form, so results are a shareable URL) with the buttons
  "Search" and "Clear".
- Paging: `Pagination` under the list, with a "Page 2 of 5" style status.
- Nothing to show: `EmptyState` with an icon, a title that says what is empty ("No members yet",
  "No members match your search"), one sentence of help and, when useful, the next action.

## Forms

- Each field: `Label` → control → `FieldHint` (`id="<field>-hint"`) → `FieldError`
  (`id` gives `<field>-error`). Link them with `aria-describedby` (`describedBy()` / `fieldAria()`)
  and set `aria-invalid` on errors.
- Validate on the server with zod; show field errors next to the field and a form-level problem
  with `FormError` at the top.
- Buttons: `FormActions` with the primary button first ("Save changes", "Create level"), then
  `Cancel` (`variant="outline"`, a link back). On phones they stack full width.
- Pending state: disable the submit button and change its label ("Saving…", "Creating…").
- After saving: `Notice tone="success"` ("Level saved.") at the top of the form, or redirect to
  the list with a success notice.
- Destructive or final actions (delete, archive, reject, void, waive, run renewals) ask first with
  `ConfirmDialog`. Never `window.confirm`.

## Messages, empty, loading and error states

| State | Use |
| --- | --- |
| Saved, sent, confirmed | `Notice tone="success"` (role `status`) |
| Something needs attention | `Notice tone="warning"` |
| Explanation or note | `Notice tone="info"` (`role="none"` when it is static text) |
| A form or action failed | `FormError` / `Notice tone="error"` (role `alert`) |
| Field error | `FieldError` |
| Empty list or no results | `EmptyState` |
| Page is loading | `loading.tsx` → `PageSkeleton` with a matching `variant` and a "Loading …" label |
| Page failed to load | `error.tsx` → `RouteError` with a plain title, never the raw error |
| Not allowed / not found | `forbidden()` / `notFound()` → shared 403 and 404 pages |

## Buttons and links

- `Button` variants: `default` for the one primary action of a page or form, `outline` for
  secondary actions and Cancel, `ghost` for icon buttons in toolbars, `destructive` for delete,
  reject and void (and the confirm button of their `ConfirmDialog`), `link` rarely.
- A link that does something primary looks like a button: `<Button asChild><Link/></Button>`.
- A text link uses `TextLink` / `linkClass("primary")`; a link inside a sentence uses
  `linkClass("inline")` (underlined, so it is not shown by colour alone).
- Icon-only buttons have an `aria-label`. Touch targets are at least 44 px on phones
  (`min-h-11 md:min-h-0` on small links).

## Wording

- Sentence case everywhere: titles, buttons, labels, table headers, menu items
  ("Membership levels", "Create level"). No all-caps (`uppercase` is blocked by the lint rule).
- The same word for the same action:

  | Action | Say | Not |
  | --- | --- | --- |
  | Save edits to something that exists | Save changes | Save profile, Update, Submit |
  | Make something new | Create *thing* | Add, New, Save |
  | Leave a form without saving | Cancel | Back, Close, Discard |
  | Remove for good | Delete | Remove, Erase |
  | Hide but keep | Archive / Restore | Disable |
  | Run a search | Search / Clear | Apply, Filter, Reset |
  | Retry after an error | Try again | Retry, Reload |

- Messages say what happened and what to do next, in plain words ("We could not load the
  invoices. Check your connection, then try again.").
- Money is shown with `formatPhp()` (₱1,250.00); dates use Asia/Manila (`formatMemberDate`).

## Brand

Every ThinkBIT Labs product shares one brand layer: Labs blue leads, and two helper accents each
have one job. Only the product glyph changes between products.

| Element | What it is | Where |
| --- | --- | --- |
| Typeface | Titillium Web 400/600/700 (ThinkBIT's own site font), self-hosted from `@fontsource/titillium-web` (OFL-1.1). Titles `font-bold tracking-tight`, body regular. No extra-bold or black weights | `src/app/layout.tsx`, `--font-sans` in `globals.css` |
| Labs blue | `--brand` #2457D6: logo tile, stripe, selected nav item, chart highlight. Buttons and links use `--primary` #1F4FC4 (white text passes 4.5:1); lighter in dark mode | `globals.css`, `BRAND_HEX` in `src/config/brand.ts` |
| Green accent | `--money` #11A37F means money or something done: paid, active, dues. As text use `--money-ink` on `--money-tint` | `globals.css` |
| Violet accent | `--people` #8B5CF6 means people and events: members, levels like Lifetime, history. As text use `--people-ink` on `--people-tint` | `globals.css` |
| Neutrals | Ink `--foreground` #1C2330 (never pure black), `--muted-foreground` #4B5260, `--border` #E4E6EA, page `--background` #F6F6F7, white cards and sidebar | `globals.css` |
| Stripe | `BrandStripe`: 5 px line on top of every screen, blue 0–62 %, green 62–81 %, violet 81–100 %, hard stops (`bg-brand-stripe`) | `src/components/brand/brand.tsx` |
| Logo | `ProductMark` (blue tile, three Labs dots in white, green and violet, white member-card glyph) and `Wordmark` (product name over "by ThinkBIT Labs"). The favicon is the same mark | `src/components/brand/brand.tsx`, `src/app/icon.svg` |
| Avatars | `IllustratedAvatar`: a drawn face picked from the person's name (same person, same face), colours from the `--av-*` tokens. Used wherever there is no photo: header menu, member list and detail, member dashboard, profile | `src/components/brand/illustrated-avatar.tsx` |
| Icons | `IconChip`: a lucide icon on a tinted square. Tones `brand`, `money`, `people`, `quiet`, `danger`. Used on dashboard numbers, status tiles and section headings (`PageSection icon=…`) | `src/components/ui/icon-chip.tsx` |
| Status and level badges | `Badge` tones `money` (active, paid), `brand` (due, pending), `danger` (grace, overdue, suspended), `quiet` (lapsed, closed), each with an icon. Level chips: Regular-type levels blue, Lifetime/Patron violet, Student/Junior green, others neutral | `member-status-badge.tsx`, `level-chip.tsx`, `dues/status-badge.tsx` |
| Charts | Neutral grey bars (`--chart-quiet` #8A94A3) with the item that matters in blue. Categories in order blue, violet, green (`--chart-1..3`) | `globals.css` |
| Sign-in and standalone pages | Split screen: blue `--mark` panel with white text, the wordmark, `APP_TAGLINE` and `BrandArt`; the stripe on top; the form on the right. Phones show a brand bar above the form | `StandalonePage`, `src/components/brand/brand-art.tsx` |

- Helper accents appear only as graphics (icons, thin lines, chart marks) or as their darker
  `-ink` text on their light `-tint`; never as large solid blocks.
- No orange and no pure black anywhere. The amber `--warning` is kept for warning notices only.
- Keep text in sentence case; no all-caps labels, no coloured words in titles.
- An organization's own colour (org banner, member card) still wins inside that organization's
  space; the ThinkBIT Labs brand frames it (header, stripe, typeface).

## Colours and dark mode

- Colours come only from the theme tokens in `src/app/globals.css` (`bg-background`, `bg-card`,
  `bg-muted`, `bg-accent`, `bg-primary`, `bg-brand`, `text-foreground`, `text-muted-foreground`,
  `text-primary`, `text-destructive`, `text-success`, `text-warning`, `border`, `bg-paper`,
  `bg-overlay`, ...). The ThinkBIT brand blue is `--brand`; `--primary` follows it.
- No hex/rgb/oklch values, no Tailwind palette classes (`bg-white`, `text-red-600`, ...) and no
  `uppercase` in `src/`: the `no-restricted-syntax` rule in `eslint.config.mjs` fails `npm run lint`,
  and `src/lib/ui/colour-lint.test.ts` tests the rule.
- Allowed exceptions, listed in `eslint.config.mjs`: `src/config/brand.ts` (the one hex copy of
  the brand colour, for the colour picker and the card), `src/lib/domain/membership-card.ts`
  (the card is a standalone SVG/PNG picture) and `src/lib/domain/organization-settings.ts`
  (picks readable text for an org's own colour). An organization's chosen brand colour is applied
  inline from the database; that is data, not a hard-coded colour.
- `bg-paper` stays white in both themes: use it only behind things that must be on white
  (QR codes, uploaded logos).
- Dark mode: every token has a value in `.dark`. The theme switch (Light, Dark, Same as device)
  is in the app header, the public header and on the standalone pages; the choice is kept in
  `localStorage` (`membership-theme`) and applied before the first paint by the script in
  `src/app/layout.tsx`. When you add a token, give it a dark value and check contrast (WCAG AA:
  4.5:1 for text, 3:1 for borders of controls) in both themes.

## Accessibility checklist

- Check at 375 px and 1440 px, light and dark. `e2e/ui-consistency.spec.ts` runs axe on every page
  at both widths in both themes and fails on serious or critical issues.
- One `h1` per page, headings in order, landmarks (`header`, `nav`, `main`) from the shells.
- Labels on every input, `aria-label` on icon-only buttons, visible focus rings
  (`focus-visible:ring-[3px] focus-visible:ring-ring/50`).
