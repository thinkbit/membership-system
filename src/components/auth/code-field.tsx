"use client";

import { useState, type ClipboardEvent, type Ref } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { normalizeCodeInput } from "@/lib/auth/code-input";

/**
 * One-time code field for the email sign-in code and the authenticator code (MEM-02-4).
 * - Opens the number keyboard on phones (inputMode="numeric") and offers SMS/email autofill.
 * - Accepts paste: "123 456", "123-456" or "Your code: 123456" all become "123456".
 * - A visible <label> plus a hint (and the error, when there is one) via aria-describedby,
 *   so a screen reader announces "6-digit code, edit text, Paste or type the code…".
 * Without JavaScript the server still strips spaces and dashes (otpSchema / totpCodeSchema).
 */
export function CodeField({
  id = "code",
  name = "code",
  label,
  hint,
  length = 6,
  errorId,
  autoFocus,
  ref,
}: {
  id?: string;
  name?: string;
  label: string;
  hint: string;
  length?: number;
  /** Id of the error message for this field; marks the field invalid and links the message. */
  errorId?: string;
  autoFocus?: boolean;
  ref?: Ref<HTMLInputElement>;
}) {
  const [value, setValue] = useState("");
  const hintId = `${id}-hint`;

  function handlePaste(event: ClipboardEvent<HTMLInputElement>) {
    const pasted = event.clipboardData.getData("text");
    if (!pasted) return;
    event.preventDefault();
    setValue(normalizeCodeInput(pasted, length));
  }

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        ref={ref}
        id={id}
        name={name}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        enterKeyHint="go"
        spellCheck={false}
        required
        autoFocus={autoFocus}
        value={value}
        onChange={(event) => setValue(normalizeCodeInput(event.target.value, length))}
        onPaste={handlePaste}
        aria-invalid={errorId ? true : undefined}
        aria-describedby={errorId ? `${hintId} ${errorId}` : hintId}
        className="h-11 text-center font-mono text-lg tracking-[0.4em] md:text-lg"
      />
      <p id={hintId} className="text-sm text-muted-foreground">
        {hint}
      </p>
    </div>
  );
}
