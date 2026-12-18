/**
 * App-wide constants. The second scaffold (event-certificates) differs mainly here.
 */
export const APP_NAME = "Membership System";
export const APP_SHORT_NAME = "Membership";
export const APP_DESCRIPTION =
  "Applications, membership levels, dues, renewals, member cards and a public verify page.";

/** One line on the sign-in brand panel: what the product does, in the member's words. */
export const APP_TAGLINE = "Members, dues, renewals and member cards for your club, in one place.";

/** Postgres schema that holds every table of this app (see supabase/migrations). */
export const DB_SCHEMA = "membership" as const;
