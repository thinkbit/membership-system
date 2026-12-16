"use client";

import Link from "next/link";
import { useActionState, type FocusEvent } from "react";

import { saveLevel, type LevelFormState, type LevelFormValues } from "@/app/(app)/o/[slug]/levels/actions";
import { FieldError, FieldHint, FormActions, FormError } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  duesInputValue,
  LEVEL_APPROVAL_LABELS,
  LEVEL_APPROVALS,
  LEVEL_DESCRIPTION_MAX_LENGTH,
  LEVEL_NAME_MAX_LENGTH,
  LEVEL_PERIOD_LABELS,
  LEVEL_PERIODS,
  type LevelField,
} from "@/lib/domain/membership-level";
import { parsePhp } from "@/lib/domain/money";
import { Textarea } from "@/components/ui/textarea";

type LevelFormProps = {
  slug: string;
  /** null creates a new level. */
  levelId: string | null;
  initialValues: LevelFormValues;
};

const APPROVAL_HINTS = {
  auto: "No review: they become members as soon as they apply, then pay their dues.",
  review: "An owner or admin approves or rejects each application first.",
} as const;

const PERIOD_HINTS = {
  year: "Members renew once a year.",
  month: "Members renew once a month.",
  lifetime: "Members pay once and never renew.",
} as const;

/** Shows typed dues the way they are saved: "1500.5" becomes "1,500.50". Leaves invalid input as typed. */
function formatDuesOnBlur(event: FocusEvent<HTMLInputElement>) {
  const centavos = parsePhp(event.currentTarget.value);
  if (centavos !== null) event.currentTarget.value = duesInputValue(centavos);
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
            className="pl-7 tabular-nums"
            onBlur={formatDuesOnBlur}
            aria-invalid={errors.dues ? true : undefined}
            aria-describedby={describedBy("dues", "dues-hint")}
            placeholder="1,500.50"
          />
        </div>
        <FieldHint id="dues-hint">
          In pesos with up to two decimals, for example 1,500.50. Enter 0 for a free level.
        </FieldHint>
        <FieldError id="dues" message={errors.dues} />
      </div>

      <fieldset
        className="space-y-2"
        aria-invalid={errors.period ? true : undefined}
        aria-describedby={describedBy("period")}
      >
        <legend className="text-sm font-medium">How often members pay</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {LEVEL_PERIODS.map((period) => (
            <label
              key={period}
              className="flex min-h-11 cursor-pointer items-start gap-2 rounded-md border px-3 py-2 text-sm has-checked:border-primary has-checked:bg-accent has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50"
            >
              <input
                type="radio"
                name="period"
                value={period}
                defaultChecked={values.period === period}
                className="mt-0.5 size-4 shrink-0 accent-primary outline-none"
              />
              <span>
                <span className="font-medium">{LEVEL_PERIOD_LABELS[period]}</span>
                <span className="block text-xs text-muted-foreground">{PERIOD_HINTS[period]}</span>
              </span>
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
        <legend className="text-sm font-medium">How applications are approved</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {LEVEL_APPROVALS.map((approval) => (
            <label
              key={approval}
              className="flex min-h-11 cursor-pointer items-start gap-2 rounded-md border px-3 py-2 text-sm has-checked:border-primary has-checked:bg-accent has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50"
            >
              <input
                type="radio"
                name="approval"
                value={approval}
                defaultChecked={values.approval === approval}
                className="mt-0.5 size-4 shrink-0 accent-primary outline-none"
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
