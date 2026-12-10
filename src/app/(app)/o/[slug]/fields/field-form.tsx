"use client";

import Link from "next/link";
import { useActionState, useEffect, useState } from "react";

import {
  saveCustomField,
  type CustomFieldFormState,
  type CustomFieldFormValues,
} from "@/app/(app)/o/[slug]/fields/actions";
import { FormAlert } from "@/components/form-alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  CUSTOM_FIELD_LABEL_MAX_LENGTH,
  CUSTOM_FIELD_MAX_OPTIONS,
  CUSTOM_FIELD_TYPE_DESCRIPTIONS,
  CUSTOM_FIELD_TYPE_LABELS,
  CUSTOM_FIELD_TYPES,
  type CustomFieldFormField,
  type CustomFieldType,
} from "@/lib/domain/custom-field";
import { cn } from "@/lib/utils";

type FieldFormProps = {
  slug: string;
  /** null adds a new field. */
  fieldId: string | null;
  initialValues: CustomFieldFormValues;
  /** Types that cannot be chosen, with the reason shown under the type list. */
  disabledTypes?: { types: CustomFieldType[]; reason: string };
};

const ERROR_ORDER: CustomFieldFormField[] = ["label", "fieldType", "options"];
const FOCUS_TARGET: Record<CustomFieldFormField, string> = {
  label: "label",
  fieldType: "fieldType-first",
  options: "options",
};

function FieldError({ field, message }: { field: CustomFieldFormField; message?: string }) {
  if (!message) return null;
  return (
    <p id={`${field}-error`} className="text-sm text-destructive">
      {message}
    </p>
  );
}

/**
 * Add or edit one custom field of the join form (MEM-04-5): label, type, choice options and
 * whether it is required. The server action checks everything again, including the government
 * ID blocklist. After a rejected save the error summary is announced and focus moves to the first
 * invalid field.
 */
export function FieldForm({ slug, fieldId, initialValues, disabledTypes }: FieldFormProps) {
  const [state, formAction, pending] = useActionState<CustomFieldFormState, FormData>(
    saveCustomField.bind(null, slug, fieldId),
    {},
  );
  const values = state.values ?? initialValues;
  const errors = state.errors ?? {};
  // Which type is picked, so the options box shows only for choice fields. A rejected save sends
  // back the type that was picked, so this stays in step with the re-mounted radios.
  const [fieldType, setFieldType] = useState<string>(values.fieldType);

  // A new result from the server: focus the first invalid field.
  useEffect(() => {
    const first = ERROR_ORDER.find((field) => state.errors?.[field]);
    if (first) document.getElementById(FOCUS_TARGET[first])?.focus();
  }, [state]);

  const describedBy = (field: CustomFieldFormField, hint?: string) =>
    [errors[field] ? `${field}-error` : null, hint].filter(Boolean).join(" ") || undefined;
  const errorCount = ERROR_ORDER.filter((field) => errors[field]).length;
  const disabled = new Set(disabledTypes?.types ?? []);
  const firstEnabledType = CUSTOM_FIELD_TYPES.find((type) => !disabled.has(type));

  return (
    // key: re-mount with the submitted values after a rejected save, so nothing typed is lost.
    <form key={JSON.stringify(values)} action={formAction} className="space-y-6" noValidate>
      {state.message && <FormAlert>{state.message}</FormAlert>}
      {errorCount > 0 && (
        <FormAlert>
          {errorCount === 1 ? "Fix the field marked below, then save again." : `Fix the ${errorCount} fields marked below, then save again.`}
        </FormAlert>
      )}

      <div className="space-y-2">
        <Label htmlFor="label">Label</Label>
        <Input
          id="label"
          name="label"
          defaultValue={values.label}
          required
          maxLength={CUSTOM_FIELD_LABEL_MAX_LENGTH}
          autoComplete="off"
          className="h-11 sm:h-9"
          aria-invalid={errors.label ? true : undefined}
          aria-describedby={describedBy("label", "label-hint")}
          placeholder="Course / Degree"
        />
        <p id="label-hint" className="text-xs text-muted-foreground">
          The question applicants see on the join page, up to {CUSTOM_FIELD_LABEL_MAX_LENGTH} characters. Government
          IDs (TIN, SSS, PhilHealth, Pag-IBIG, passport, driver&apos;s license and the like) are not collected.
        </p>
        <FieldError field="label" message={errors.label} />
      </div>

      <fieldset className="space-y-2" aria-describedby={describedBy("fieldType", disabledTypes ? "fieldType-hint" : undefined)}>
        <legend className="text-sm font-medium">Type</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {CUSTOM_FIELD_TYPES.map((type) => (
            <label
              key={type}
              className={cn(
                "flex min-h-11 items-start gap-2 rounded-md border px-3 py-2 text-sm has-checked:border-primary has-checked:bg-accent has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50",
                disabled.has(type) ? "cursor-not-allowed opacity-60" : "cursor-pointer",
              )}
            >
              <input
                id={type === firstEnabledType ? "fieldType-first" : undefined}
                type="radio"
                name="fieldType"
                value={type}
                defaultChecked={values.fieldType === type}
                disabled={disabled.has(type)}
                onChange={() => setFieldType(type)}
                className="mt-0.5 size-4 accent-primary outline-none"
              />
              <span>
                <span className="font-medium">{CUSTOM_FIELD_TYPE_LABELS[type]}</span>
                <span className="block text-xs text-muted-foreground">{CUSTOM_FIELD_TYPE_DESCRIPTIONS[type]}</span>
              </span>
            </label>
          ))}
        </div>
        {disabledTypes && (
          <p id="fieldType-hint" className="text-xs text-muted-foreground">
            {disabledTypes.reason}
          </p>
        )}
        <FieldError field="fieldType" message={errors.fieldType} />
      </fieldset>

      {fieldType === "choice" && (
        <div className="space-y-2">
          <Label htmlFor="options">Options</Label>
          <textarea
            id="options"
            name="options"
            defaultValue={values.options}
            rows={5}
            aria-invalid={errors.options ? true : undefined}
            aria-describedby={describedBy("options", "options-hint")}
            placeholder={"Small\nMedium\nLarge"}
            className={cn(
              "w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-2 text-base shadow-xs transition-[color,box-shadow] outline-none placeholder:text-muted-foreground md:text-sm dark:bg-input/30",
              "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
              "aria-invalid:border-destructive aria-invalid:ring-destructive/20",
            )}
          />
          <p id="options-hint" className="text-xs text-muted-foreground">
            One option per line, at least one and up to {CUSTOM_FIELD_MAX_OPTIONS}. Applicants pick one.
          </p>
          <FieldError field="options" message={errors.options} />
        </div>
      )}

      <div className="flex items-start gap-3">
        <input
          id="required"
          name="required"
          type="checkbox"
          defaultChecked={values.required}
          aria-describedby="required-hint"
          className="mt-0.5 size-5 shrink-0 accent-primary outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        />
        <div className="space-y-1">
          <Label htmlFor="required">Required</Label>
          <p id="required-hint" className="text-xs text-muted-foreground">
            Applicants cannot send the join form without answering it.
          </p>
        </div>
      </div>

      <div className="flex flex-col-reverse gap-2 sm:flex-row">
        <Button asChild variant="outline" className="h-11 sm:h-9">
          <Link href={`/o/${slug}/fields`}>Cancel</Link>
        </Button>
        <Button type="submit" className="h-11 sm:h-9" disabled={pending}>
          {pending ? "Saving…" : fieldId === null ? "Add field" : "Save changes"}
        </Button>
      </div>
    </form>
  );
}
