"use client";

import { RouteError } from "@/components/route-error";

export default function RenewalsError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError title="We could not load the renewals" error={error} retry={retry} />;
}
