import { cache } from "react";

import { slugSchema } from "@/lib/domain/organization";
import { sniffImageType, LOGO_MAX_BYTES } from "@/lib/domain/organization-settings";
import {
  buildCardSvg,
  cardAvailability,
  isValidMemberNumber,
  toVerifiedMember,
  verifyUrl,
  type CardAvailability,
  type VerifiedMember,
} from "@/lib/domain/membership-card";
import { getMyPortalMemberships, type PortalMembership } from "@/lib/member-portal";
import { ORG_LOGO_BUCKET } from "@/lib/org-logo";
import { createClient } from "@/lib/supabase/server";
import { VERIFY_RATE_LIMITED_CODE } from "@/lib/verify-rate-limit";

/**
 * Membership card and verify data (MEM-08-2). Cards are only built from the signed-in user's own
 * memberships (getMyPortalMemberships filters on members.profile_id); the public verify lookup
 * goes through membership.verify_member(), which returns name, level and active/lapsed only.
 */

export type MyCard = {
  membership: PortalMembership;
  availability: CardAvailability;
  /** Standalone SVG of the card, when availability.kind === "card". */
  svg: string | null;
  /** The public verify page the card's QR code opens, when there is a card. */
  verifyUrl: string | null;
};

/**
 * The org logo as a data: URI, so the card SVG is self-contained (an SVG shown as an image, or
 * drawn onto a canvas for the PNG, may not load external files). Null when there is no logo or it
 * cannot be read: the card then shows the org's initials.
 */
export async function getLogoDataUri(logoPath: string | null): Promise<string | null> {
  if (!logoPath) return null;
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.storage.from(ORG_LOGO_BUCKET).download(logoPath);
    if (error || !data || data.size === 0 || data.size > LOGO_MAX_BYTES) return null;
    const bytes = new Uint8Array(await data.arrayBuffer());
    const mime = sniffImageType(bytes);
    if (!mime) return null;
    return `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
  } catch {
    return null;
  }
}

/** One card (or a message instead of a card) per membership of the signed-in user. */
export async function getMyCards(siteUrl: string): Promise<MyCard[]> {
  const memberships = await getMyPortalMemberships();
  const logos = new Map<string, Promise<string | null>>();
  const logoFor = (path: string | null) => {
    if (!path) return Promise.resolve(null);
    if (!logos.has(path)) logos.set(path, getLogoDataUri(path));
    return logos.get(path)!;
  };

  return Promise.all(
    memberships.map(async (membership): Promise<MyCard> => {
      const availability = cardAvailability(membership.summary.status, membership.memberNo);
      if (availability.kind !== "card" || !membership.memberNo) return { membership, availability, svg: null, verifyUrl: null };
      const url = verifyUrl(siteUrl, membership.orgSlug, membership.memberNo);
      const svg = buildCardSvg({
        orgName: membership.orgName,
        orgColor: membership.orgColor,
        logoDataUri: await logoFor(membership.orgLogoPath),
        memberName: membership.fullName,
        memberNo: membership.memberNo,
        levelName: membership.summary.levelName,
        expiresOn: membership.summary.expiresOn,
        status: membership.summary.status,
        verifyUrl: url,
      });
      return { membership, availability, svg, verifyUrl: url };
    }),
  );
}

export class VerifyLoadError extends Error {
  constructor() {
    super("Could not verify this member.");
    this.name = "VerifyLoadError";
  }
}

/** The visitor made too many verify lookups recently (verify_member() raised VR001). */
export class VerifyRateLimitError extends Error {
  constructor() {
    super("Too many member checks. Try again in a few minutes.");
    this.name = "VerifyRateLimitError";
  }
}

const CLIENT_KEY_PATTERN = /^[0-9a-f]{64}$/;

/**
 * Public verify lookup: name, level and active/lapsed, or null for a malformed or unknown slug or
 * member number (the page shows "No member found"). `clientKey` is the visitor's hashed IP
 * (verifyClientKey()); the database counts lookups per key. Throws VerifyRateLimitError when the
 * visitor is over the limit and VerifyLoadError when the lookup fails for any other reason.
 */
export const verifyMember = cache(
  async (slug: string, memberNo: string, clientKey: string): Promise<VerifiedMember | null> => {
    if (!slugSchema.safeParse(slug).success || !isValidMemberNumber(memberNo)) return null;
    if (!CLIENT_KEY_PATTERN.test(clientKey)) throw new VerifyLoadError();
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("verify_member", {
      org_slug: slug,
      member_number: memberNo.trim(),
      client_key: clientKey,
    });
    if (error?.code === VERIFY_RATE_LIMITED_CODE) throw new VerifyRateLimitError();
    if (error) throw new VerifyLoadError();
    return toVerifiedMember(Array.isArray(data) ? data[0] : null);
  },
);
