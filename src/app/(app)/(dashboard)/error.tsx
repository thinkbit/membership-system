"use client";

import { RouteError } from "@/components/loading/route-error";

export default function DashboardError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError title="We could not load your dashboard" error={error} retry={retry} />;
}
