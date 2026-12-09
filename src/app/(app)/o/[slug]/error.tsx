"use client";

import { RouteError } from "@/components/route-error";

export default function OrgError({ retry }: { error: unknown; retry: () => void }) {
  return <RouteError retry={retry} title="We could not load this organization page" />;
}
