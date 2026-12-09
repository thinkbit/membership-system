"use client";

import Link from "next/link";
import { useActionState } from "react";

import { saveLevel, type LevelFormState, type LevelFormValues } from "@/app/(app)/o/[slug]/levels/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  LEVEL_APPROVAL_LABELS,
  LEVEL_APPROVALS,
  LEVEL_DESCRIPTION_MAX_LENGTH,
  LEVEL_NAME_MAX_LENGTH,
  LEVEL_PERIOD_LABELS,
  LEVEL_PERIODS,
  type LevelField,
} from "@/lib/domain/membership-level";
import { cn } from "@/lib/utils";

type LevelFormProps = {
  slug: string;
  /** null creates a new level. */
  levelId: string | null;
  initialValues: LevelFormValues;
};

const APPROVAL_HINTS = {
  auto: "Applicants become members as soon as they apply (then pay dues).",
  review: "An owner or admin approves each application first.",
} as const;

function FieldError({ field, message }: { field: LevelField; message?: string }) {
  if (!message) return null;
  return (
    <p id={`${field}-error`} role="alert" className="text-sm text-destructive">
      {message}
    </p>
  );
}

export function LevelForm({ slug, levelId, initialValues }: LevelFormProps) {
  const [state, formAction, pending] = useActionState<LevelFormState, FormData>(
    saveLevel.bind(null, slug, levelId),
    {},
  );
  const values = state.values ?? initialValues;
  const errors = state.errors ?? {};
  const describedBy = (field: LevelField, hint?: string) =>
    [errors[field] ? `${field}-error` : null, hint].filter(Boolean).join(" ") || undefined;

  return (
    // key: re-mount with the submitted values after a rejected save, so nothing typed is lost.
    <form key={JSON.stringify(values)} action={formAction} className="space-y-6" noValidate>
      {state.message && (
        <p
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {state.message}
        </p>
      )}

      <div className="space-y-2">
        <Label htmlFor="name">Level name</Label>
        <Input
          id="name"
          name="name"
          defaultValue={values.name}
          required
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={describedBy("name", "name-hint")}
          placeholder="Regular"
        />
        <p id="name-hint" className="text-xs text-muted-foreground">
          Up to {LEVEL_NAME_MAX_LENGTH} characters. Must be unique in this organization.
        </p>
        <FieldError field="name" message={errors.name} />
      </div>

      <div className="space-y-2">
        <Label htmlFor="description">Description (optional)</Label>
        <textarea
          id="description"
          name="description"
          defaultValue={values.description}
          maxLength={LEVEL_DESCRIPTION_MAX_LENGTH}
          rows={3}
          aria-invalid={errors.description ? true : undefined}
          aria-describedby={describedBy("description", "description-hint")}
          placeholder="Who this level is for. Shown on the join page."
          className={cn(
            "w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-2 text-base shadow-xs transition-[color,box-shadow] outline-none placeholder:text-muted-foreground md:text-sm dark:bg-input/30",
            "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
            "aria-invalid:border-destructive aria-invalid:ring-destructive/20",
          )}
        />
        <p id="description-hint" className="text-xs text-muted-foreground">
          Up to {LEVEL_DESCRIPTION_MAX_LENGTH} characters.
        </p>
        <FieldError field="description" message={errors.description} />
      </div>

      <div className="space-y-2">
        <Label htmlFor="dues">Dues (₱)</Label>
        <div className="relative">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-muted-foreground"
          >
            ₱
          </span>
          <Input
            id="dues"
            name="dues"
            defaultValue={values.dues}
            inputMode="decimal"
            autoComplete="off"
            required
            className="pl-7"
            aria-invalid={errors.dues ? true : undefined}
            aria-describedby={describedBy("dues", "dues-hint")}
            placeholder="1,500.50"
          />
        </div>
        <p id="dues-hint" className="text-xs text-muted-foreground">
          In pesos, up to two decimals. Enter 0 for a free level.
        </p>
        <FieldError field="dues" message={errors.dues} />
      </div>

      <fieldset
        className="space-y-2"
        aria-invalid={errors.period ? true : undefined}
        aria-describedby={describedBy("period")}
      >
        <legend className="text-sm font-medium">Billing period</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {LEVEL_PERIODS.map((period) => (
            <label
              key={period}
              className="flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm has-checked:border-primary has-checked:bg-accent has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50"
            >
              <input
                type="radio"
                name="period"
                value={period}
                defaultChecked={values.period === period}
                className="size-4 accent-primary outline-none"
              />
              {LEVEL_PERIOD_LABELS[period]}
            </label>
          ))}
        </div>
        <FieldError field="period" message={errors.period} />
      </fieldset>

      <fieldset
        className="space-y-2"
        aria-invalid={errors.approval ? true : undefined}
        aria-describedby={describedBy("approval")}
      >
        <legend className="text-sm font-medium">Approval</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {LEVEL_APPROVALS.map((approval) => (
            <label
              key={approval}
              className="flex cursor-pointer items-start gap-2 rounded-md border px-3 py-2 text-sm has-checked:border-primary has-checked:bg-accent has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50"
            >
              <input
                type="radio"
                name="approval"
                value={approval}
                defaultChecked={values.approval === approval}
                className="mt-0.5 size-4 accent-primary outline-none"
              />
              <span>
                <span className="font-medium">{LEVEL_APPROVAL_LABELS[approval]}</span>
                <span className="block text-xs text-muted-foreground">{APPROVAL_HINTS[approval]}</span>
              </span>
            </label>
          ))}
        </div>
        <FieldError field="approval" message={errors.approval} />
      </fieldset>

      <div className="space-y-2">
        <Label htmlFor="maxMembers">Maximum members (optional)</Label>
        <Input
          id="maxMembers"
          name="maxMembers"
          defaultValue={values.maxMembers}
          inputMode="numeric"
          autoComplete="off"
          className="sm:max-w-48"
          aria-invalid={errors.maxMembers ? true : undefined}
          aria-describedby={describedBy("maxMembers", "maxMembers-hint")}
          placeholder="No limit"
        />
        <p id="maxMembers-hint" className="text-xs text-muted-foreground">
          Approvals stop once this many members hold the level. Leave empty for no limit.
        </p>
        <FieldError field="maxMembers" message={errors.maxMembers} />
      </div>

      <div className="flex flex-col-reverse gap-2 sm:flex-row">
        <Button asChild variant="outline">
          <Link href={`/o/${slug}/levels`}>Cancel</Link>
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : levelId === null ? "Create level" : "Save changes"}
        </Button>
      </div>
    </form>
  );
}
