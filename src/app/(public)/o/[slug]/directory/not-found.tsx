import Link from "next/link";
import { BookUser } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";

/**
 * Unknown club, or a club that has not turned its directory on (MEM-08-5). Both look the same, so
 * the page does not reveal whether a club exists. Rendered inside the public layout's <main>, so it
 * has no <main> of its own.
 */
export default function PublicDirectoryNotFound() {
  return (
    <EmptyState
      icon={BookUser}
      headingLevel="h1"
      title="No public directory"
      description="This club does not publish a member directory."
      action={
        <Button asChild variant="outline">
          <Link href="/directory">See club directories</Link>
        </Button>
      }
    />
  );
}
