"use client";

import { useActionState } from "react";

import { inviteOfficer, type InviteState } from "@/app/(app)/o/[slug]/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { INVITE_ROLE_HINTS, INVITE_ROLE_LABELS, INVITE_ROLES } from "@/lib/domain/organization-settings";
import { describedBy, FieldError, FormError } from "./form-bits";

export function InviteForm({ slug }: { slug: string }) {
  const [state, formAction, pending] = useActionState(inviteOfficer.bind(null, slug), {} as InviteState);
  const errors = state.errors ?? {};

  return (
    <form action={formAction} className="space-y-4" noValidate>
      <FormError message={state.message} />
      {state.invitedEmail && (
        <p role="status" className="rounded-md border bg-accent px-3 py-2 text-sm text-accent-foreground">
          Invitation queued for {state.invitedEmail}. It appears in the outbox; no real email is sent.
        </p>
      )}

      <div className="space-y-2">
        <Label htmlFor="invite-email">Email address</Label>
        <Input
          id="invite-email"
          name="email"
          type="email"
          defaultValue={state.values?.email ?? ""}
          autoComplete="off"
          required
          placeholder="treasurer@example.com"
          aria-invalid={errors.email ? true : undefined}
          aria-describedby={describedBy("invite-email", !!errors.email, "invite-email-hint")}
        />
        <p id="invite-email-hint" className="text-xs text-muted-foreground">
          They become an officer when they sign in with this email address.
        </p>
        <FieldError id="invite-email" message={errors.email} />
      </div>

      <fieldset
        className="space-y-2"
        aria-invalid={errors.role ? true : undefined}
        aria-describedby={describedBy("invite-role", !!errors.role)}
      >
        <legend className="text-sm font-medium">Role</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {INVITE_ROLES.map((role) => (
            <label
              key={role}
              className="flex cursor-pointer items-start gap-2 rounded-md border px-3 py-2 text-sm has-checked:border-primary has-checked:bg-accent has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50"
            >
              <input
                type="radio"
                name="role"
                value={role}
                defaultChecked={(state.values?.role ?? "admin") === role}
                className="mt-0.5 size-4 accent-primary outline-none"
              />
              <span>
                <span className="block font-medium">{INVITE_ROLE_LABELS[role]}</span>
                <span className="block text-xs text-muted-foreground">{INVITE_ROLE_HINTS[role]}</span>
              </span>
            </label>
          ))}
        </div>
        <FieldError id="invite-role" message={errors.role} />
      </fieldset>

      <Button type="submit" disabled={pending}>
        {pending ? "Inviting…" : "Send invitation"}
      </Button>
    </form>
  );
}
