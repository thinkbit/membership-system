import type { Metadata } from "next";
import Link from "next/link";
import { ShieldX } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { StandalonePage } from "@/components/standalone-page";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Access denied" };

// Shown (with HTTP 403) when a non-admin opens /admin/*. See src/lib/supabase/middleware.ts.
export default function ForbiddenPage() {
  return (
    <StandalonePage width="lg">
      <EmptyState
        icon={ShieldX}
        title="403 · Access denied"
        description="You don't have permission to view this page. Ask an admin if you think this is a mistake."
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
