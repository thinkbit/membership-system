"use client";

import { useActionState, useEffect, useRef } from "react";

import { verifyTotpCode, type CodeFormState } from "@/app/mfa/actions";
import { CodeField } from "@/components/auth/code-field";
import { FormAlert } from "@/components/auth/form-alert";
import { Button } from "@/components/ui/button";

const initialState: CodeFormState = {};
const ERROR_ID = "code-error";

export function VerifyForm({ next }: { next: string }) {
  const [state, formAction, pending] = useActionState(verifyTotpCode, initialState);
  const codeInput = useRef<HTMLInputElement>(null);

  // A wrong code: put the cursor back in the field (the alert is read out by itself).
  useEffect(() => {
    if (state.message) codeInput.current?.focus();
  }, [state]);

  return (
    <form action={formAction} className="space-y-3" noValidate>
      {state.message && <FormAlert id={ERROR_ID}>{state.message}</FormAlert>}
      <input type="hidden" name="next" value={next} />
      <CodeField
        ref={codeInput}
        label="Authenticator code"
        hint="Open your authenticator app and enter the 6-digit code it shows now."
        errorId={state.message ? ERROR_ID : undefined}
        autoFocus
      />
      <Button type="submit" className="w-full" size="lg" disabled={pending}>
        {pending ? "Checking…" : "Continue"}
      </Button>
    </form>
  );
}
