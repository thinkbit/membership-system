import Link from "next/link";
import { IdCard } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";

/**
 * Someone else's member id, or one that does not exist (MEM-08-4). Rendered inside the app shell,
 * so it has no <main> of its own (the root not-found page has one, which nested a second main
 * landmark here).
 */
export default function MembershipNotFound() {
  return (
    <EmptyState
      icon={IdCard}
      headingLevel="h1"
      title="Membership not found"
      description="This membership does not exist or is not linked to your account."
      action={
        <Button asChild variant="outline">
          <Link href="/">Back to dashboard</Link>
        </Button>
      }
    />
  );
}
