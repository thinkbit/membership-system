"use client";

import { RouteError } from "@/components/route-error";

/** Covers the template list, create and edit pages when loading fails unexpectedly. */
export default function TemplatesError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError title="We could not load the email templates" error={error} retry={retry} />;
}
