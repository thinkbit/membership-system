"use client";

import { RouteError } from "@/components/route-error";

export default function OrgError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError error={error} retry={retry} title="We could not load this organization page" />;
}
