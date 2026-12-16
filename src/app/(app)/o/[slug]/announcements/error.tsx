"use client";

import { RouteError } from "@/components/route-error";

/** Covers the announcement list, create and detail pages when loading fails unexpectedly. */
export default function AnnouncementsError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError title="We could not load the announcements" error={error} retry={retry} />;
}
