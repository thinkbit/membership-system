"use client";

import { RouteError } from "@/components/loading/route-error";

export default function VerifyError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <RouteError
      title="We could not check this membership"
      description="The membership records could not be reached. Check your connection, then try again."
      error={error}
      retry={retry}
    />
  );
}
