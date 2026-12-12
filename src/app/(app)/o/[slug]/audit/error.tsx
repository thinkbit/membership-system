"use client";

import { RouteError } from "@/components/route-error";

export default function AuditLogError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError title="We could not load the audit log" error={error} retry={retry} />;
}
