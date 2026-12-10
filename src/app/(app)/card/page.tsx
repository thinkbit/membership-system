import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { Clock, IdCard, Receipt } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/lib/auth/session";
import { formatMemberDate } from "@/lib/domain/member-list";
import { CARD_HEIGHT, CARD_PNG_SCALE, CARD_WIDTH, cardFileName, svgDataUrl } from "@/lib/domain/membership-card";
import { getSiteUrl } from "@/lib/env";
import { getMyCards, type MyCard } from "@/lib/membership-card";

import { CardView } from "./card-view";

export const metadata: Metadata = { title: "Membership card" };

const HOST_PATTERN = /^[A-Za-z0-9.-]+(:\d{1,5})?$/;

/** The site's public origin for the QR code: NEXT_PUBLIC_SITE_URL, else this request's host. */
async function siteUrl(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  if (!host || !HOST_PATTERN.test(host)) return getSiteUrl();
  const proto = h.get("x-forwarded-proto") === "http" || host.startsWith("localhost") ? "http" : "https";
  return getSiteUrl(`${proto}://${host}`);
}

function cardAlt({ membership: m }: MyCard): string {
  const expires = m.summary.expiresOn ? formatMemberDate(m.summary.expiresOn) : "no end date";
  return `Membership card of ${m.orgName} for ${m.fullName}: member number ${m.memberNo}, ${m.summary.levelName} level, valid until ${expires}, ${m.summary.statusLabel}. The QR code opens the member's verify page.`;
}

function CardMessage({ card }: { card: MyCard }) {
  if (card.availability.kind !== "message") return null;
  const { reason, title, description } = card.availability;
  return (
    <EmptyState
      icon={reason === "pending_payment" || reason === "applied" ? Clock : IdCard}
      headingLevel="h3"
      title={title}
      description={description}
      className="mx-0 max-w-xl"
      action={
        reason === "pending_payment" ? (
          <Button asChild>
            <Link href={`/memberships/${card.membership.memberId}/invoices`}>
              <Receipt aria-hidden="true" />
              View open invoices
            </Link>
          </Button>
        ) : undefined
      }
    />
  );
}

/**
 * Digital membership card(s) of the signed-in member (MEM-08-2): one per membership, with org
 * branding and a QR code to the public verify page. Members without a card yet (pending payment,
 * applicants, ended memberships) see a message instead.
 */
export default async function CardPage() {
  await requireUser();
  const cards = await getMyCards(await siteUrl());

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Membership card</h1>
        <p className="text-sm text-muted-foreground">Your digital card. Anyone can scan its QR code to check your membership.</p>
      </div>

      {cards.length === 0 ? (
        <EmptyState
          icon={IdCard}
          title="No membership linked to this account"
          description="Your card appears here once a membership is linked to your account. If your club added you, sign in with the email address they have on file."
          action={
            <Button asChild variant="outline">
              <Link href="/">Back to dashboard</Link>
            </Button>
          }
        />
      ) : (
        cards.map((card) => (
          <section
            key={card.membership.memberId}
            id={`card-${card.membership.memberId}`}
            aria-labelledby={`card-${card.membership.memberId}-title`}
            className="scroll-mt-20 space-y-3"
          >
            <h2 id={`card-${card.membership.memberId}-title`} className="text-lg font-semibold break-words">
              {card.membership.orgName}
            </h2>
            {card.svg && card.membership.memberNo ? (
              <CardView
                src={svgDataUrl(card.svg)}
                width={CARD_WIDTH}
                height={CARD_HEIGHT}
                scale={CARD_PNG_SCALE}
                fileName={cardFileName(card.membership.memberNo)}
                alt={cardAlt(card)}
              />
            ) : (
              <CardMessage card={card} />
            )}
          </section>
        ))
      )}
    </div>
  );
}
