"use client";

import { RouteError } from "@/components/route-error";

export default function RenewalsBoardError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError title="We could not load the renewals board" error={error} retry={retry} />;
}
