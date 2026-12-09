"use client";

import { TriangleAlert } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";

/** Shared body for route error boundaries (error.tsx): a friendly message and a retry button. */
export function RouteError({ retry, title = "We could not load this page" }: { retry: () => void; title?: string }) {
  return (
    <EmptyState
      icon={TriangleAlert}
      title={title}
      description="Something went wrong on our side. Your changes were not lost if you already saved them. Please try again."
      action={<Button onClick={() => retry()}>Try again</Button>}
    />
  );
}
