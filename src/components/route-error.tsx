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
    // MEM-SEC: only the digest (it links to the server log line), never the raw error or its message.
    if (error) console.error("page failed to load", { digest: errorDigest(error) });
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

/** The digest Next.js puts on server errors (safe: an opaque id), or undefined. */
function errorDigest(error: unknown): string | undefined {
  const digest = typeof error === "object" && error !== null ? (error as { digest?: unknown }).digest : undefined;
  return typeof digest === "string" ? digest : undefined;
}
