"use client";

import { RouteError } from "@/components/route-error";

export default function OrgLandingError({ retry }: { error: unknown; retry: () => void }) {
  return <RouteError retry={retry} />;
}
