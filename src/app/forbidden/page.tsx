import type { Metadata } from "next";
import Link from "next/link";
import { ShieldX } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Access denied" };

// Shown (with HTTP 403) when a non-admin opens /admin/*. See src/lib/supabase/middleware.ts.
export default function ForbiddenPage() {
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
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
    </main>
  );
}
