"use client";

import { useEffect } from "react";
import { RotateCw, TriangleAlert } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";

type RouteErrorProps = {
  title?: string;
  description?: string;
  /** The caught error; logged to the console, never shown. */
  error?: unknown;
  retry: () => void;
};

/**
 * Body of every error.tsx boundary (UI.md "Errors"): a plain message (never the raw error) and a
 * "Try again" button. Built on EmptyState so error, empty and placeholder screens share one shape.
 */
export function RouteError({
  title = "We could not load this page",
  description = "Something went wrong while loading this page. Check your connection, then try again. Anything you already saved is safe.",
  error,
  retry,
}: RouteErrorProps) {
  useEffect(() => {
    if (error) console.error(error);
  }, [error]);

  return (
    <div role="alert">
      <EmptyState
        icon={TriangleAlert}
        tone="error"
        title={title}
        description={description}
        action={
          <Button type="button" onClick={() => retry()}>
            <RotateCw aria-hidden="true" />
            Try again
          </Button>
        }
      />
    </div>
  );
}
