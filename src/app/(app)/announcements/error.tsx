"use client";

import { RouteError } from "@/components/route-error";

export default function MyAnnouncementsError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError title="We could not load your announcements" error={error} retry={retry} />;
}
