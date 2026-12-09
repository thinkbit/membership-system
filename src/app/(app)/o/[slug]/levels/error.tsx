"use client";

import { RouteError } from "@/components/loading/route-error";

/** Covers the levels list, new and edit pages when loading fails unexpectedly. */
export default function LevelsError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError title="We could not load the membership levels" error={error} retry={retry} />;
}
