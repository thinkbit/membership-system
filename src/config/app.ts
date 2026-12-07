/**
 * App-wide constants. The second scaffold (event-certificates) differs mainly here.
 */
export const APP_NAME = "Membership System";
export const APP_SHORT_NAME = "Membership";
export const APP_DESCRIPTION =
  "Applications, grades, dues, renewals, CPD tracking and a public member register.";

/** Postgres schema that holds every table of this app (see supabase/migrations). */
export const DB_SCHEMA = "membership" as const;
