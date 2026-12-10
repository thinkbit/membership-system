import { SearchX } from "lucide-react";

import { EmptyState } from "@/components/empty-state";

/** Unknown club, unknown member number or a member without a card: the same answer for all. */
export default function VerifyNotFound() {
  return (
    <EmptyState
      icon={SearchX}
      headingLevel="h1"
      title="No member found"
      description="Check the member number, or scan the QR code on the membership card again. Only current and lapsed members can be verified."
    />
  );
}
