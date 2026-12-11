"use client";

import { RouteError } from "@/components/loading/route-error";

export default function MyInvoicesError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError title="We could not load your invoices" error={error} retry={retry} />;
}
