import Link from "next/link";
import { FileQuestionMark } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <EmptyState
        icon={FileQuestionMark}
        title="Page not found"
        description="The page you are looking for does not exist or has moved."
        headingLevel="h1"
        action={
          <Button asChild variant="outline">
            <Link href="/">Go home</Link>
          </Button>
        }
      />
    </main>
  );
}
