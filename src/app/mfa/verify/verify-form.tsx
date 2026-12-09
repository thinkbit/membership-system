"use client";

import { useActionState } from "react";

import { verifyTotpCode, type CodeFormState } from "@/app/mfa/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const initialState: CodeFormState = {};

export function VerifyForm({ next }: { next: string }) {
  const [state, formAction, pending] = useActionState(verifyTotpCode, initialState);

  return (
    <form action={formAction} className="space-y-3" noValidate>
      {state.message && (
        <p
          id="code-error"
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {state.message}
        </p>
      )}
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
          aria-describedby={state.message ? "code-error" : undefined}
        />
      </div>
      <Button type="submit" className="w-full" size="lg" disabled={pending}>
        {pending ? "Checking…" : "Continue"}
      </Button>
    </form>
  );
}
