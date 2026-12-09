"use client";

import { RouteError } from "@/components/loading/route-error";

export default function JoinFormError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError title="We could not load this join page" error={error} retry={retry} />;
}
