"use client";

import { useActionState, useEffect, useRef } from "react";

import { describedBy, FieldError, FormError } from "@/app/(app)/o/[slug]/_components/form-bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DISPLAY_NAME_MAX } from "@/lib/domain/member-portal";

import { updateProfile, type ProfileState } from "./actions";

type Props = { initial: { displayName: string; phone: string } };

export function ProfileForm({ initial }: Props) {
  const [state, formAction, pending] = useActionState(updateProfile, {} as ProfileState);
  const errors = state.errors ?? {};
  const values = state.values ?? { display_name: initial.displayName, phone: initial.phone };
  const savedRef = useRef<HTMLParagraphElement>(null);

  // The form re-mounts after each submit, which would drop keyboard focus to the page. Put it
  // where the result is: the first field with an error, or the "saved" message.
  useEffect(() => {
    const firstError = (["display_name", "phone"] as const).find((field) => state.errors?.[field]);
    if (firstError) document.getElementById(firstError)?.focus();
    else if (state.saved) savedRef.current?.focus();
  }, [state]);

  return (
    // key: re-mount the inputs with the saved (normalised) values after each submit.
    <form key={JSON.stringify(values)} action={formAction} className="space-y-5" noValidate>
      <FormError message={state.message} />
      {state.saved && (
        <p ref={savedRef} tabIndex={-1} role="status" className="rounded-md border bg-muted px-3 py-2 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
          Your profile was saved.
        </p>
      )}

      <div className="space-y-2">
        <Label htmlFor="display_name">
          Display name <span className="font-normal text-muted-foreground">(required)</span>
        </Label>
        <Input
          id="display_name"
          name="display_name"
          defaultValue={values.display_name}
          maxLength={DISPLAY_NAME_MAX}
          required
          autoComplete="name"
          aria-invalid={errors.display_name ? true : undefined}
          aria-describedby={describedBy("display_name", !!errors.display_name)}
        />
        <FieldError id="display_name" message={errors.display_name} />
      </div>

      <div className="space-y-2">
        <Label htmlFor="phone">Mobile or phone number</Label>
        <Input
          id="phone"
          name="phone"
          type="tel"
          inputMode="tel"
          defaultValue={values.phone}
          maxLength={20}
          autoComplete="tel"
          placeholder="0917 123 4567"
          aria-invalid={errors.phone ? true : undefined}
          aria-describedby={describedBy("phone", !!errors.phone, "phone-hint")}
        />
        <p id="phone-hint" className="text-xs text-muted-foreground">
          Optional. Digits, spaces, brackets and dashes, with an optional + at the start.
        </p>
        <FieldError id="phone" message={errors.phone} />
      </div>

      <Button type="submit" disabled={pending} className="h-11 w-full sm:h-9 sm:w-auto">
        {pending ? "Saving…" : "Save profile"}
      </Button>
    </form>
  );
}
