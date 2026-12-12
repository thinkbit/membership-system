"use client";

import { RouteError } from "@/components/route-error";

export default function CardError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError title="We could not load your membership card" error={error} retry={retry} />;
}
