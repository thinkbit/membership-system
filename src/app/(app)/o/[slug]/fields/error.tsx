"use client";

import { RouteError } from "@/components/loading/route-error";

/** Covers the join form fields list, add and edit pages when loading fails unexpectedly. */
export default function CustomFieldsError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError title="We could not load the join form fields" error={error} retry={retry} />;
}
