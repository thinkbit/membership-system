"use client";

import { RouteError } from "@/components/route-error";

export default function MembershipError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError title="We could not load this membership" error={error} retry={retry} />;
}
