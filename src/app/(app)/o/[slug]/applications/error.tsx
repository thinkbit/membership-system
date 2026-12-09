"use client";

import { RouteError } from "@/components/loading/route-error";

export default function ApplicationsError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError title="We could not load the applications" error={error} retry={retry} />;
}
