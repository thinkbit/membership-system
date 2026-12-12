"use client";

import { RouteError } from "@/components/route-error";

export default function InvoicesError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError title="We could not load the invoices" error={error} retry={retry} />;
}
