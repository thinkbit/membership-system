"use client";

import { RefreshCw } from "lucide-react";
import { useActionState } from "react";

import { runRenewalsNow, type RunRenewalsState } from "@/app/(app)/o/[slug]/renewals/actions";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";

/** "Run today's renewals" button with the result (or error) announced below it. */
export function RunRenewalsForm({ slug }: { slug: string }) {
  const [state, formAction, pending] = useActionState<RunRenewalsState, FormData>(
    runRenewalsNow.bind(null, slug),
    {},
  );

  return (
    <form action={formAction} className="space-y-3">
      <Button type="submit" disabled={pending}>
        <RefreshCw aria-hidden="true" className={pending ? "animate-spin motion-reduce:animate-none" : undefined} />
        {pending ? "Running…" : "Run today's renewals now"}
      </Button>
      <div aria-live="polite">
        {state.message &&
          (state.ok ? <Notice tone="success">{state.message}</Notice> : <Notice tone="error">{state.message}</Notice>)}
      </div>
    </form>
  );
}
