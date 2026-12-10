"use client";

import { CircleCheck, RefreshCw } from "lucide-react";
import { useActionState } from "react";

import { runRenewalsNow, type RunRenewalsState } from "@/app/(app)/o/[slug]/renewals/actions";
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
          (state.ok ? (
            <p
              role="status"
              className="flex items-start gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-sm"
            >
              <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
              {state.message}
            </p>
          ) : (
            <p
              role="alert"
              className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              {state.message}
            </p>
          ))}
      </div>
    </form>
  );
}
