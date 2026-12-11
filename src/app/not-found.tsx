import Link from "next/link";
import { FileQuestionMark } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { StandalonePage } from "@/components/standalone-page";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <StandalonePage width="lg">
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
    </StandalonePage>
  );
}
