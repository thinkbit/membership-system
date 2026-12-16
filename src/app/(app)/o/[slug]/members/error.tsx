"use client";

import { RouteError } from "@/components/route-error";

export default function MembersError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <RouteError
      title="We could not load the members"
      description="Something went wrong while loading the members. Check your connection, then try again."
      error={error}
      retry={retry}
    />
  );
}
