"use client";

import Link from "next/link";
import { useActionState } from "react";

import { saveMembershipYear, type FormMode, type MembershipYearState } from "@/app/(app)/o/[slug]/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  GRACE_DAYS_MAX,
  MEMBERSHIP_YEAR_HINTS,
  MEMBERSHIP_YEAR_LABELS,
  MEMBERSHIP_YEARS,
} from "@/lib/domain/organization-settings";
import { describedBy, FieldError, FormError } from "./form-bits";

type Props = {
  slug: string;
  mode: FormMode;
  initial: { membershipYear: string; graceDays: number };
  skipHref?: string;
};

export function MembershipYearForm({ slug, mode, initial, skipHref }: Props) {
  const [state, formAction, pending] = useActionState(saveMembershipYear.bind(null, slug, mode), {} as MembershipYearState);
  const errors = state.errors ?? {};
  const values = state.values ?? { membership_year: initial.membershipYear, grace_days: String(initial.graceDays) };

  return (
    <form action={formAction} className="space-y-6" noValidate>
      <FormError message={state.message} />

      <fieldset
        className="space-y-2"
        aria-invalid={errors.membership_year ? true : undefined}
        aria-describedby={describedBy("membership_year", !!errors.membership_year)}
      >
        <legend className="text-sm font-medium">Membership year</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {MEMBERSHIP_YEARS.map((year) => (
            <label
              key={year}
              className="flex cursor-pointer items-start gap-2 rounded-md border px-3 py-2 text-sm has-checked:border-primary has-checked:bg-accent has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50"
            >
              <input
                type="radio"
                name="membership_year"
                value={year}
                defaultChecked={values.membership_year === year}
                className="mt-0.5 size-4 accent-primary outline-none"
              />
              <span>
                <span className="block font-medium">{MEMBERSHIP_YEAR_LABELS[year]}</span>
                <span className="block text-xs text-muted-foreground">{MEMBERSHIP_YEAR_HINTS[year]}</span>
              </span>
            </label>
          ))}
        </div>
        <FieldError id="membership_year" message={errors.membership_year} />
      </fieldset>

      <div className="space-y-2">
        <Label htmlFor="grace_days">Grace period (days)</Label>
        <Input
          id="grace_days"
          name="grace_days"
          defaultValue={values.grace_days}
          inputMode="numeric"
          autoComplete="off"
          required
          className="max-w-32"
          aria-invalid={errors.grace_days ? true : undefined}
          aria-describedby={describedBy("grace_days", !!errors.grace_days, "grace_days-hint")}
        />
        <p id="grace_days-hint" className="text-xs text-muted-foreground">
          How long an expired member keeps access before they lapse. 0 to {GRACE_DAYS_MAX} days.
        </p>
        <FieldError id="grace_days" message={errors.grace_days} />
      </div>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
        {skipHref && (
          <Button asChild variant="ghost">
            <Link href={skipHref}>Skip for now</Link>
          </Button>
        )}
        <Button type="submit" disabled={pending} className="sm:ml-auto">
          {pending ? "Saving…" : mode === "wizard" ? "Save and continue" : "Save changes"}
        </Button>
      </div>
    </form>
  );
}
