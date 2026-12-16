"use client";

import { RouteError } from "@/components/route-error";

/** Covers the outbox list and the email preview when loading fails unexpectedly. */
export default function OutboxError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError title="We could not load the outbox" error={error} retry={retry} />;
}
