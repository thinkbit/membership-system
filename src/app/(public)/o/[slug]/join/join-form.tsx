"use client";

import { CircleCheck } from "lucide-react";
import { useActionState, useEffect, useRef } from "react";

import { submitApplication, type JoinFormState, type JoinFormValues } from "@/app/(public)/o/[slug]/join/actions";
import { FormAlert } from "@/components/form-alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  CUSTOM_FIELD_FILE_ACCEPT,
  CUSTOM_FIELD_FILE_HINT,
} from "@/lib/domain/custom-field";
import {
  ANSWER_TEXT_MAX_LENGTH,
  answerFieldName,
  APPLICANT_EMAIL_MAX_LENGTH,
  APPLICANT_NAME_MAX_LENGTH,
  joinFormErrorSummary,
  joinFormErrorTargets,
  type JoinFormErrorTarget,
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

/** Join form controls are at least 44 px tall (touch target size on phones). */
const controlClass = cn(
  "h-11 w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-2 text-base shadow-xs transition-[color,box-shadow] outline-none md:text-sm dark:bg-input/30",
  "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
  "aria-invalid:border-destructive aria-invalid:ring-destructive/20",
);

/**
 * A field's error, right under it. Linked to the field with aria-describedby, so a screen reader
 * reads it when the field gets focus; the summary above the form is the live announcement.
 */
function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="text-sm text-destructive">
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
  filesNotAttached = [],
}: {
  orgName: string;
  levelName: string;
  email: string;
  autoApproved: boolean;
  /** Labels of file fields whose upload failed after the application was saved. */
  filesNotAttached?: string[];
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  // The form is replaced by this message: move focus to it so keyboard and screen reader users
  // land on the result instead of the top of the page.
  useEffect(() => headingRef.current?.focus(), []);
  return (
    <section
      aria-labelledby="join-confirmation-title"
      className="mx-auto flex max-w-lg flex-col items-center rounded-xl border bg-card px-6 py-10 text-center"
    >
      <CircleCheck aria-hidden="true" className="mb-4 size-10 text-primary" />
      <h2
        id="join-confirmation-title"
        ref={headingRef}
        tabIndex={-1}
        className="rounded-sm text-xl font-semibold tracking-tight outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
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
      {filesNotAttached.length > 0 && (
        <FormAlert className="mt-4 text-left">
          Your application was sent, but we could not attach {filesNotAttached.join(" and ")}. {orgName} may ask you
          to send {filesNotAttached.length === 1 ? "it" : "them"} another way.
        </FormAlert>
      )}
    </section>
  );
}

/** The privacy notice the applicant accepts. Bump PRIVACY_NOTICE_VERSION when this text changes. */
function PrivacyNotice({ orgName }: { orgName: string }) {
  return (
    <section
      id="privacy-notice"
      aria-labelledby="privacy-notice-title"
      className="space-y-2 rounded-md border bg-muted/40 p-3 text-sm text-muted-foreground"
    >
      <h2 id="privacy-notice-title" className="font-medium text-foreground">
        Privacy notice
      </h2>
      <p>
        {orgName} collects your name, email address, chosen level and the answers on this form (including any files
        you upload) to review your application and, if approved, to manage your membership and dues. Only the
        organization&apos;s officers can see your application, and only its owners and admins can open your files.{" "}
        {orgName} does not ask for government ID numbers.
      </p>
      <p>
        Your data is processed under the Data Privacy Act of 2012 (RA 10173). You may ask {orgName} to access, correct
        or delete your personal data, or withdraw your consent, at any time.
      </p>
    </section>
  );
}

function CustomFieldInput({
  field,
  value,
  error,
  chooseAgain,
}: {
  field: JoinFormField;
  value: string;
  error?: string;
  /** A file was chosen before the form came back with errors: the browser does not keep it. */
  chooseAgain?: boolean;
}) {
  const id = `field-${field.id}`;
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  const label = `${field.label}${field.required ? "" : " (optional)"}`;
  const common = {
    id,
    name: answerFieldName(field.id),
    defaultValue: value,
    required: field.required,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": error ? errorId : undefined,
  } as const;

  if (field.fieldType === "file") {
    return (
      <div className="space-y-2">
        <Label htmlFor={id}>{label}</Label>
        <input
          id={id}
          name={answerFieldName(field.id)}
          type="file"
          accept={CUSTOM_FIELD_FILE_ACCEPT}
          required={field.required}
          aria-invalid={error ? true : undefined}
          aria-describedby={[error ? errorId : null, hintId].filter(Boolean).join(" ")}
          className={cn(
            controlClass,
            "h-auto min-h-11 cursor-pointer py-2 file:mr-3 file:h-7 file:cursor-pointer file:rounded-md file:border-0 file:bg-secondary file:px-3 file:text-sm file:font-medium file:text-secondary-foreground",
          )}
        />
        <p id={hintId} className="text-xs text-muted-foreground">
          {CUSTOM_FIELD_FILE_HINT} Only the organization&apos;s owners and admins can open it.
          {chooseAgain && !error && " Choose the file again before you submit: files are not kept when the form has errors."}
        </p>
        <FieldError id={errorId} message={error} />
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      {field.fieldType === "text" && <Input {...common} maxLength={ANSWER_TEXT_MAX_LENGTH} className="h-11" />}
      {field.fieldType === "date" && <Input {...common} type="date" className="h-11 sm:max-w-56" />}
      {field.fieldType === "choice" && (
        <select {...common} className={cn(controlClass, "py-1 sm:max-w-72")}>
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

/** Id of the element that gets focus for an invalid field (the chosen or first level radio for the level). */
function errorTargetElementId(target: JoinFormErrorTarget, levels: JoinLevel[], levelId: string): string {
  if ("answer" in target) return `field-${target.answer}`;
  if (target.field === "levelId") return `level-${levels.some((l) => l.id === levelId) ? levelId : levels[0]?.id}`;
  return target.field;
}

export function JoinForm({ slug, orgName, levels, fields, initialLevelId }: JoinFormProps) {
  const [state, formAction, pending] = useActionState<JoinFormState, FormData>(
    submitApplication.bind(null, slug),
    { status: "editing" },
  );

  // After a rejected submission, move focus to the first invalid field (its error is read with it).
  useEffect(() => {
    if (state.status !== "editing" || !state.errors) return;
    const [first] = joinFormErrorTargets(state.errors, fields.map((field) => field.id));
    if (first) document.getElementById(errorTargetElementId(first, levels, state.values?.levelId ?? ""))?.focus();
  }, [state, fields, levels]);

  if (state.status === "submitted") {
    return (
      <Confirmation
        orgName={state.orgName}
        levelName={state.levelName}
        email={state.email}
        autoApproved={state.autoApproved}
        filesNotAttached={state.filesNotAttached}
      />
    );
  }

  const values: JoinFormValues = state.values ?? {
    name: "",
    email: "",
    levelId: initialLevelId,
    consent: false,
    answers: {},
    files: [],
  };
  const errors = state.errors ?? {};
  const answerErrors = errors.answers ?? {};
  const errorTargets = joinFormErrorTargets(errors, fields.map((field) => field.id));

  return (
    // key: re-mount with the submitted values after a rejected submission, so nothing typed is lost.
    <form key={JSON.stringify(values)} action={formAction} className="space-y-8" noValidate>
      {(state.message || errorTargets.length > 0) && (
        <FormAlert>{state.message ?? joinFormErrorSummary(errorTargets.length)}</FormAlert>
      )}

      <fieldset className="space-y-3">
        <legend className="mb-3 text-base font-semibold">1. Choose a membership level</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {levels.map((level) => (
            <label
              key={level.id}
              className="flex cursor-pointer items-start gap-3 rounded-lg border p-4 text-sm has-checked:border-primary has-checked:bg-accent has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50"
            >
              <input
                id={`level-${level.id}`}
                type="radio"
                name="levelId"
                value={level.id}
                defaultChecked={values.levelId === level.id}
                required
                aria-describedby={errors.levelId ? "levelId-error" : undefined}
                className="mt-0.5 size-5 shrink-0 accent-primary outline-none"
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
            className="h-11"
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
            className="h-11"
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
            chooseAgain={values.files.includes(field.id)}
          />
        ))}
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="mb-3 text-base font-semibold">3. Privacy</legend>
        <PrivacyNotice orgName={orgName} />
        <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-md py-1 text-sm">
          <input
            id="consent"
            type="checkbox"
            name="consent"
            value="on"
            defaultChecked={values.consent}
            required
            aria-invalid={errors.consent ? true : undefined}
            aria-describedby={errors.consent ? "consent-error privacy-notice" : "privacy-notice"}
            className="mt-0.5 size-5 shrink-0 accent-primary focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
          />
          <span>
            I have read the privacy notice above and agree that {orgName} may use my name, email address, chosen
            level and answers to review my application and manage my membership.
          </span>
        </label>
        <FieldError id="consent-error" message={errors.consent} />
      </fieldset>

      <Button type="submit" size="lg" className="h-11 w-full sm:w-auto" disabled={pending}>
        {pending ? "Sending…" : "Submit application"}
      </Button>
    </form>
  );
}
