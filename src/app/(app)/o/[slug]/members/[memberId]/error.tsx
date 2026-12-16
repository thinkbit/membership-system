"use client";

import { RouteError } from "@/components/route-error";

export default function MemberError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError title="We could not load this member" error={error} retry={retry} />;
}
