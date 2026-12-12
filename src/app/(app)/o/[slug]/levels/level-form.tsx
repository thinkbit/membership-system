"use client";

import Link from "next/link";
import { useActionState } from "react";

import { saveLevel, type LevelFormState, type LevelFormValues } from "@/app/(app)/o/[slug]/levels/actions";
import { FieldError, FieldHint, FormActions, FormError } from "@/components/form-field";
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
import { Textarea } from "@/components/ui/textarea";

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
      <FormError message={state.message} />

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
        <FieldHint id="name-hint">
          Up to {LEVEL_NAME_MAX_LENGTH} characters. Must be unique in this organization.
        </FieldHint>
        <FieldError id="name" message={errors.name} />
      </div>

      <div className="space-y-2">
        <Label htmlFor="description">Description (optional)</Label>
        <Textarea
          id="description"
          name="description"
          defaultValue={values.description}
          maxLength={LEVEL_DESCRIPTION_MAX_LENGTH}
          rows={3}
          aria-invalid={errors.description ? true : undefined}
          aria-describedby={describedBy("description", "description-hint")}
          placeholder="Who this level is for. Shown on the join page."
        />
        <FieldHint id="description-hint">
          Up to {LEVEL_DESCRIPTION_MAX_LENGTH} characters.
        </FieldHint>
        <FieldError id="description" message={errors.description} />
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
        <FieldHint id="dues-hint">
          In pesos, up to two decimals. Enter 0 for a free level.
        </FieldHint>
        <FieldError id="dues" message={errors.dues} />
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
        <FieldError id="period" message={errors.period} />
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
        <FieldError id="approval" message={errors.approval} />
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
        <FieldHint id="maxMembers-hint">
          Approvals stop once this many members hold the level. Leave empty for no limit.
        </FieldHint>
        <FieldError id="maxMembers" message={errors.maxMembers} />
      </div>

      <FormActions>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : levelId === null ? "Create level" : "Save changes"}
        </Button>
        <Button asChild variant="outline">
          <Link href={`/o/${slug}/levels`}>Cancel</Link>
        </Button>
      </FormActions>
    </form>
  );
}
