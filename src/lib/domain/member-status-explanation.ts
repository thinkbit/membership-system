import type { MemberStatus } from "./member-status";

/**
 * MEM-07-4: Grace and Lapsed are never shown by colour alone. Wherever the status appears, its
 * label comes with one short sentence in plain words. Officers read about the member; the member
 * reads about their own membership.
 */
export type StatusAudience = "officer" | "member";

const EXPLANATIONS: Partial<Record<MemberStatus, Record<StatusAudience, string>>> = {
  grace: {
    officer: "Expired and not paid yet. Benefits continue until the grace period ends, then the membership lapses.",
    member: "Your membership has expired. Pay the renewal before the grace period ends to keep it.",
  },
  lapsed: {
    officer: "The grace period ended without payment. Paying the renewal makes the member active again.",
    member: "Your membership lapsed because the renewal was not paid. Pay it to be reinstated.",
  },
};

/** The plain-language sentence for Grace and Lapsed; null for every other status. */
export function memberStatusExplanation(status: MemberStatus, audience: StatusAudience = "officer"): string | null {
  return EXPLANATIONS[status]?.[audience] ?? null;
}
