"use client";

import { RouteError } from "@/components/loading/route-error";

export default function PaymentsReportError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError title="We could not load the payments report" error={error} retry={retry} />;
}
