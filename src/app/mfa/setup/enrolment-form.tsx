"use client";

import { useActionState, useEffect, useRef } from "react";

import { totpEnrolment, type EnrolmentState } from "@/app/mfa/actions";
import { CodeField } from "@/components/auth/code-field";
import { Notice } from "@/components/notice";
import { Button } from "@/components/ui/button";
import { formatSetupKey } from "@/lib/auth/code-input";
import { CopyButton } from "../copy-button";

const defaultState: EnrolmentState = { status: "idle" };
const ERROR_ID = "enrol-error";

/**
 * Two steps in one form: show the QR code with the setup key as text beside it, then check the
 * first code. Everything works by keyboard: when the QR code appears, focus moves to its heading,
 * then Tab reaches "Copy setup key", the code field and "Turn on two-step verification".
 */
export function EnrolmentForm({ next, initialState = defaultState }: { next: string; initialState?: EnrolmentState }) {
  const [state, formAction, pending] = useActionState(totpEnrolment, initialState);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const factorId = state.status === "scan" ? state.factorId : null;
  const hasMessage = Boolean(state.message);

  // A new QR code: start keyboard and screen reader users at step 1, not in the middle of the page.
  useEffect(() => {
    if (factorId) stepHeading.current?.focus();
  }, [factorId]);

  // A wrong code: put the cursor back in the field (the alert is read out by itself).
  useEffect(() => {
    if (hasMessage && state.status === "scan") codeInput.current?.focus();
  }, [state, hasMessage]);

  if (state.status === "idle") {
    return (
      <form action={formAction} className="space-y-4">
        {state.message && <Notice tone="error">{state.message}</Notice>}
        <input type="hidden" name="intent" value="start" />
        <Button type="submit" className="w-full" size="lg" disabled={pending}>
          {pending ? "Preparing…" : "Set up authenticator app"}
        </Button>
      </form>
    );
  }

  return (
    <div className="space-y-6">
      <section aria-labelledby="enrol-step-1" className="space-y-3">
        <h2 id="enrol-step-1" ref={stepHeading} tabIndex={-1} className="rounded-sm text-sm font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
          Step 1 of 2: Add this site to your authenticator app
        </h2>
        <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
          {/* eslint-disable-next-line @next/next/no-img-element -- inline SVG data URL from Supabase */}
          <img
            src={state.qrCode}
            alt="QR code to scan with your authenticator app. The same setup key is shown as text next to it."
            width={160}
            height={160}
            className="size-40 shrink-0 rounded-md border bg-paper p-2"
          />
          <div className="w-full min-w-0 space-y-2 text-sm">
            <p className="text-muted-foreground">Scan the QR code, or type this setup key into the app:</p>
            <p id="setup-key" className="rounded-md bg-muted px-3 py-2 font-mono text-base break-words text-foreground select-all">
              <span className="sr-only">Setup key: </span>
              {formatSetupKey(state.secret)}
            </p>
            <CopyButton value={state.secret} label="Copy setup key" />
          </div>
        </div>
      </section>

      <form action={formAction} className="space-y-3" noValidate>
        <h2 className="text-sm font-medium">Step 2 of 2: Enter the 6-digit code the app shows</h2>
        {state.message && <Notice tone="error" id={ERROR_ID}>{state.message}</Notice>}
        <input type="hidden" name="intent" value="confirm" />
        <input type="hidden" name="factorId" value={state.factorId} />
        <input type="hidden" name="next" value={next} />
        <CodeField
          ref={codeInput}
          label="Authenticator code"
          hint="The code changes every 30 seconds. Enter the one the app shows now."
          errorId={state.message ? ERROR_ID : undefined}
        />
        <Button type="submit" className="w-full" size="lg" disabled={pending}>
          {pending ? "Checking…" : "Turn on two-step verification"}
        </Button>
      </form>

      <form action={formAction}>
        <input type="hidden" name="intent" value="start" />
        <Button type="submit" variant="ghost" className="w-full" disabled={pending}>
          Start over with a new QR code
        </Button>
      </form>
    </div>
  );
}
