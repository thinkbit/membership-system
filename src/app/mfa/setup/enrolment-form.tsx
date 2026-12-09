"use client";

import { useActionState } from "react";

import { totpEnrolment, type EnrolmentState } from "@/app/mfa/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const initialState: EnrolmentState = { status: "idle" };

/** Two steps in one form: show the QR code and setup key, then check the first code. */
export function EnrolmentForm({ next }: { next: string }) {
  const [state, formAction, pending] = useActionState(totpEnrolment, initialState);

  const message = state.message && (
    <p
      role="alert"
      className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
    >
      {state.message}
    </p>
  );

  if (state.status === "idle") {
    return (
      <form action={formAction} className="space-y-4">
        {message}
        <input type="hidden" name="intent" value="start" />
        <Button type="submit" className="w-full" size="lg" disabled={pending}>
          {pending ? "Preparing…" : "Set up authenticator app"}
        </Button>
      </form>
    );
  }

  return (
    <div className="space-y-6">
      <ol className="space-y-4 text-sm">
        <li className="space-y-3">
          <p>
            <span className="font-medium">1. Scan this QR code</span> with your authenticator app.
          </p>
          {/* eslint-disable-next-line @next/next/no-img-element -- inline SVG data URL from Supabase */}
          <img
            src={state.qrCode}
            alt="QR code for your authenticator app. If you cannot scan it, enter the setup key shown below."
            width={176}
            height={176}
            className="mx-auto rounded-md border bg-white p-2"
          />
          <div className="space-y-1">
            <p className="text-muted-foreground">Can&apos;t scan it? Enter this setup key in the app instead:</p>
            <code className="block rounded-md bg-muted px-3 py-2 font-mono text-sm break-all select-all">
              {state.secret}
            </code>
          </div>
        </li>
        <li>
          <p>
            <span className="font-medium">2. Enter the 6-digit code</span> the app shows for this site.
          </p>
        </li>
      </ol>

      <form action={formAction} className="space-y-3" noValidate>
        {message}
        <input type="hidden" name="intent" value="confirm" />
        <input type="hidden" name="factorId" value={state.factorId} />
        <input type="hidden" name="next" value={next} />
        <div className="space-y-1.5">
          <Label htmlFor="code">Authenticator code</Label>
          <Input
            id="code"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9 ]{6,7}"
            maxLength={7}
            required
            autoFocus
            aria-invalid={state.message ? true : undefined}
          />
        </div>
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
