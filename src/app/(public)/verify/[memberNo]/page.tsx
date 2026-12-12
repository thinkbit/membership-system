import type { Metadata } from "next";
import { QrCode } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Page, PageHeader } from "@/components/page";

export const metadata: Metadata = { title: "Verify a member", robots: { index: false, follow: false } };

/**
 * Member numbers are only unique within a club, so verification lives at
 * /o/<club>/verify/<member no> (MEM-08), the link in the card's QR code. This older path has no
 * club, so it never looks anyone up and only explains where to go.
 */
export default function VerifyWithoutClubPage() {
  return (
    <Page width="content">
      <PageHeader title="Verify a member" />
      <EmptyState
        icon={QrCode}
        title="Scan the QR code on the membership card"
        description="Each club has its own verify page. Scan the member's card, or open the link from the card, to see their name, level and whether their membership is active."
      />
    </Page>
  );
}
