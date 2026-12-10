"use client";

import { CircleCheck } from "lucide-react";
import { useActionState } from "react";

import { submitApplication, type JoinFormState, type JoinFormValues } from "@/app/(public)/o/[slug]/join/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  ANSWER_TEXT_MAX_LENGTH,
  answerFieldName,
  APPLICANT_EMAIL_MAX_LENGTH,
  APPLICANT_NAME_MAX_LENGTH,
  type JoinFormField,
} from "@/lib/domain/application";
import { cn } from "@/lib/utils";

/** A level as shown on the join page (dues already formatted in ₱). */
export type JoinLevel = {
  id: string;
  name: string;
  description: string | null;
  duesLabel: string;
  needsReview: boolean;
};

type JoinFormProps = {
  slug: string;
  orgName: string;
  levels: JoinLevel[];
  fields: JoinFormField[];
  initialLevelId: string;
};

const controlClass = cn(
  "w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-2 text-base shadow-xs transition-[color,box-shadow] outline-none md:text-sm dark:bg-input/30",
  "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
  "aria-invalid:border-destructive aria-invalid:ring-destructive/20",
);

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="text-sm text-destructive">
      {message}
    </p>
  );
}

/**
 * Shown after a successful submission. It must read the same whether or not the email already
 * belongs to a member, and must not promise an approval: an auto-approve level still sends the
 * application to the review queue when the level is full or the email is already a member.
 */
export function Confirmation({
  orgName,
  levelName,
  email,
  autoApproved,
}: {
  orgName: string;
  levelName: string;
  email: string;
  autoApproved: boolean;
}) {
  return (
    <section
      aria-labelledby="join-confirmation-title"
      className="mx-auto flex max-w-lg flex-col items-center rounded-xl border bg-card px-6 py-10 text-center"
    >
      <CircleCheck aria-hidden="true" className="mb-4 size-10 text-primary" />
      <h2 id="join-confirmation-title" className="text-xl font-semibold tracking-tight">
        Application sent
      </h2>
      <p className="mt-2 text-sm text-muted-foreground">
        Thank you for applying to {orgName} as <span className="font-medium text-foreground">{levelName}</span>.
      </p>
      <p className="mt-2 text-sm text-muted-foreground">
        {autoApproved
          ? "Most applications for this level are approved right away. We will email "
          : "An officer will review your application. We will email "}
        <span className="font-medium break-all text-foreground">{email}</span>
        {autoApproved
          ? " your member number and first invoice, or the decision if an officer needs to review it."
          : " with the decision."}
      </p>
    </section>
  );
}

/** The privacy notice the applicant accepts. Bump PRIVACY_NOTICE_VERSION when this text changes. */
function PrivacyNotice({ orgName }: { orgName: string }) {
  return (
    <div id="privacy-notice" className="space-y-2 rounded-md border bg-muted/40 p-3 text-sm text-muted-foreground">
      <p className="font-medium text-foreground">Privacy notice</p>
      <p>
        {orgName} collects your name, email address, chosen level and the answers on this form to review your
        application and, if approved, to manage your membership and dues. Only the organization&apos;s officers can
        see your application.
      </p>
      <p>
        Your data is processed under the Data Privacy Act of 2012 (RA 10173). You may ask {orgName} to access, correct
        or delete your personal data, or withdraw your consent, at any time.
      </p>
    </div>
  );
}

function CustomFieldInput({
  field,
  value,
  error,
}: {
  field: JoinFormField;
  value: string;
  error?: string;
}) {
  const id = `field-${field.id}`;
  const errorId = `${id}-error`;
  const label = `${field.label}${field.required ? "" : " (optional)"}`;
  const common = {
    id,
    name: answerFieldName(field.id),
    defaultValue: value,
    required: field.required,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? errorId : undefined,
  } as const;

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      {field.fieldType === "text" && <Input {...common} maxLength={ANSWER_TEXT_MAX_LENGTH} />}
      {field.fieldType === "date" && <Input {...common} type="date" className="sm:max-w-56" />}
      {field.fieldType === "choice" && (
        <select {...common} className={cn(controlClass, "h-9 py-1 sm:max-w-72")}>
          <option value="">Choose…</option>
          {field.options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      )}
      <FieldError id={errorId} message={error} />
    </div>
  );
}

export function JoinForm({ slug, orgName, levels, fields, initialLevelId }: JoinFormProps) {
  const [state, formAction, pending] = useActionState<JoinFormState, FormData>(
    submitApplication.bind(null, slug),
    { status: "editing" },
  );

  if (state.status === "submitted") {
    return (
      <Confirmation
        orgName={state.orgName}
        levelName={state.levelName}
        email={state.email}
        autoApproved={state.autoApproved}
      />
    );
  }

  const values: JoinFormValues = state.values ?? {
    name: "",
    email: "",
    levelId: initialLevelId,
    consent: false,
    answers: {},
  };
  const errors = state.errors ?? {};
  const answerErrors = errors.answers ?? {};

  return (
    // key: re-mount with the submitted values after a rejected submission, so nothing typed is lost.
    <form key={JSON.stringify(values)} action={formAction} className="space-y-8" noValidate>
      {state.message && (
        <p
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {state.message}
        </p>
      )}

      <fieldset
        className="space-y-3"
        aria-invalid={errors.levelId ? true : undefined}
        aria-describedby={errors.levelId ? "levelId-error" : undefined}
      >
        <legend className="mb-3 text-base font-semibold">1. Choose a membership level</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {levels.map((level) => (
            <label
              key={level.id}
              className="flex cursor-pointer items-start gap-3 rounded-lg border p-4 text-sm has-checked:border-primary has-checked:bg-accent has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50"
            >
              <input
                type="radio"
                name="levelId"
                value={level.id}
                defaultChecked={values.levelId === level.id}
                required
                className="mt-1 size-4 shrink-0 accent-primary outline-none"
              />
              <span className="min-w-0 space-y-1">
                <span className="block font-medium">{level.name}</span>
                <span className="block font-semibold text-foreground">{level.duesLabel}</span>
                {level.description && <span className="block text-muted-foreground">{level.description}</span>}
                <span className="block text-xs text-muted-foreground">
                  {level.needsReview ? "An officer reviews each application." : "Instant approval."}
                </span>
              </span>
            </label>
          ))}
        </div>
        <FieldError id="levelId-error" message={errors.levelId} />
      </fieldset>

      <fieldset className="space-y-4">
        <legend className="mb-3 text-base font-semibold">2. Your details</legend>
        <div className="space-y-2">
          <Label htmlFor="name">Full name</Label>
          <Input
            id="name"
            name="name"
            defaultValue={values.name}
            autoComplete="name"
            maxLength={APPLICANT_NAME_MAX_LENGTH}
            required
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={errors.name ? "name-error" : undefined}
          />
          <FieldError id="name-error" message={errors.name} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="email">Email address</Label>
          <Input
            id="email"
            name="email"
            type="email"
            inputMode="email"
            defaultValue={values.email}
            autoComplete="email"
            maxLength={APPLICANT_EMAIL_MAX_LENGTH}
            required
            aria-invalid={errors.email ? true : undefined}
            aria-describedby={errors.email ? "email-error email-hint" : "email-hint"}
          />
          <p id="email-hint" className="text-xs text-muted-foreground">
            We send updates about your application here.
          </p>
          <FieldError id="email-error" message={errors.email} />
        </div>
        {fields.map((field) => (
          <CustomFieldInput
            key={field.id}
            field={field}
            value={values.answers[field.id] ?? ""}
            error={answerErrors[field.id]}
          />
        ))}
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="mb-3 text-base font-semibold">3. Privacy</legend>
        <PrivacyNotice orgName={orgName} />
        <label className="flex cursor-pointer items-start gap-3 text-sm">
          <input
            type="checkbox"
            name="consent"
            value="on"
            defaultChecked={values.consent}
            required
            aria-invalid={errors.consent ? true : undefined}
            aria-describedby={errors.consent ? "consent-error privacy-notice" : "privacy-notice"}
            className="mt-0.5 size-4 shrink-0 accent-primary focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
          />
          <span>I have read the privacy notice and agree to {orgName} processing my personal data as described.</span>
        </label>
        <FieldError id="consent-error" message={errors.consent} />
      </fieldset>

      <Button type="submit" size="lg" className="w-full sm:w-auto" disabled={pending}>
        {pending ? "Sending…" : "Submit application"}
      </Button>
    </form>
  );
}
