import type { ReactNode } from "react";

import { Notice } from "@/components/notice";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

/**
 * Form building blocks (UI.md "Forms"). A field is: label, control, optional hint, optional error.
 * Ids follow one convention so the control can point at its hint and error:
 *   hint  -> `${id}-hint`, error -> `${id}-error`, and fieldAria(id, ...) builds the aria props.
 */

/** aria-invalid and aria-describedby for the control of field `id`. */
export function fieldAria(id: string, { hint = false, error }: { hint?: boolean; error?: string | null }) {
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(" ");
  return {
    "aria-invalid": error ? true : undefined,
    "aria-describedby": describedBy || undefined,
  } as const;
}

/** Ids for aria-describedby: hint first, then the error when there is one. */
export function describedBy(id: string, hasError: boolean, hintId?: string): string | undefined {
  const ids = [hintId, hasError ? `${id}-error` : undefined].filter(Boolean);
  return ids.length ? ids.join(" ") : undefined;
}

/**
 * Inline field error, linked to its control with aria-describedby={`${id}-error`}.
 * announce={false} drops role="alert" for forms whose error summary at the top is the live
 * announcement (join form, custom field form), so a screen reader does not read every error twice.
 */
export function FieldError({
  id,
  message,
  announce = true,
  className,
}: {
  id: string;
  message?: string | null;
  announce?: boolean;
  className?: string;
}) {
  if (!message) return null;
  return (
    <p id={`${id}-error`} role={announce ? "alert" : undefined} className={cn("text-sm text-destructive", className)}>
      {message}
    </p>
  );
}

/** Help text under a control. */
export function FieldHint({ id, children, className }: { id?: string; children: ReactNode; className?: string }) {
  return (
    <p id={id} className={cn("text-xs text-muted-foreground", className)}>
      {children}
    </p>
  );
}

type FormFieldProps = {
  /** Id of the control; the label points at it. */
  id: string;
  label: ReactNode;
  hint?: ReactNode;
  error?: string | null;
  className?: string;
  children: ReactNode;
};

/** Label + control + hint + error, stacked. Give the control {...fieldAria(id, { hint: !!hint, error })}. */
export function FormField({ id, label, hint, error, className, children }: FormFieldProps) {
  return (
    <div className={cn("space-y-2", className)}>
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <FieldHint id={`${id}-hint`}>{hint}</FieldHint>}
      <FieldError id={id} message={error} />
    </div>
  );
}

/**
 * Button row at the end of a form: primary action first on desktop, on top on phones, with
 * Cancel (outline) next to it. Buttons are full width on phones.
 */
export function FormActions({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center [&>*]:w-full sm:[&>*]:w-auto",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** Form-level error (server or network problem) above the fields: an error Notice, or nothing. */
export function FormError({ message }: { message?: string | null }) {
  if (!message) return null;
  return <Notice tone="error">{message}</Notice>;
}
