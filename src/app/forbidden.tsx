import Link from "next/link";
import { ShieldX } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { StandalonePage } from "@/components/standalone-page";
import { Button } from "@/components/ui/button";

/**
 * Rendered with HTTP 403 when a page or server action calls forbidden() from next/navigation
 * (for example a treasurer posting to a membership level action). Same wording as /forbidden.
 */
export default function Forbidden() {
  return (
    <StandalonePage width="lg">
      <EmptyState
        icon={ShieldX}
        title="403 · Access denied"
        description="You don't have permission to do this. Ask an owner or admin of the organization if you think this is a mistake."
        headingLevel="h1"
        action={
          <Button asChild>
            <Link href="/">Back to dashboard</Link>
          </Button>
        }
      />
    </StandalonePage>
  );
}
