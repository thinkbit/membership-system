"use client";

import { RouteError } from "@/components/loading/route-error";

/** Covers the 2FA setup and code pages when loading the status fails. */
export default function MfaError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError title="We could not check your two-step verification" error={error} retry={retry} />;
}
