"use client";

import Link from "next/link";
import { useActionState, useState } from "react";

import { saveTemplate, type TemplateFormState, type TemplateFormValues } from "@/app/(app)/o/[slug]/templates/actions";
import { EmailPreview } from "@/components/communications/email-preview";
import { FieldError, FieldHint, FormActions, FormError } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  findUnknownMergeFields,
  MERGE_FIELD_LABELS,
  MERGE_FIELDS,
  mergeFieldToken,
  renderMergeFields,
  SAMPLE_MERGE_VALUES,
  TEMPLATE_BODY_MAX_LENGTH,
  TEMPLATE_NAME_MAX_LENGTH,
  TEMPLATE_SUBJECT_MAX_LENGTH,
  unknownMergeFieldMessage,
  type TemplateField,
} from "@/lib/domain/email-template";

type TemplateFormProps = {
  slug: string;
  /** null creates a new template. */
  templateId: string | null;
  initialValues: TemplateFormValues;
};

/** Create or edit an email template, with a live preview filled with example values. */
export function TemplateForm(props: TemplateFormProps) {
  const [state, formAction, pending] = useActionState<TemplateFormState, FormData>(
    saveTemplate.bind(null, props.slug, props.templateId),
    {},
  );
  const values = state.values ?? props.initialValues;
  // key: re-mount with the submitted values after a rejected save, so nothing typed is lost.
  return (
    <TemplateFields
      key={JSON.stringify(values)}
      {...props}
      values={values}
      state={state}
      formAction={formAction}
      pending={pending}
    />
  );
}

function TemplateFields({
  slug,
  templateId,
  values,
  state,
  formAction,
  pending,
}: TemplateFormProps & {
  values: TemplateFormValues;
  state: TemplateFormState;
  formAction: (formData: FormData) => void;
  pending: boolean;
}) {
  const [subject, setSubject] = useState(values.subject);
  const [body, setBody] = useState(values.body);
  const errors = state.errors ?? {};
  const describedBy = (field: TemplateField, hint?: string) =>
    [hint, errors[field] ? `${field}-error` : null].filter(Boolean).join(" ") || undefined;

  const unknown = findUnknownMergeFields(`${subject}\n${body}`);
  const preview = {
    subject: renderMergeFields(subject, SAMPLE_MERGE_VALUES).text,
    text: renderMergeFields(body, SAMPLE_MERGE_VALUES).text,
  };

  return (
    <form action={formAction} className="space-y-6" noValidate>
      <FormError message={state.message} />

      <div className="space-y-2">
        <Label htmlFor="name">Template name</Label>
        <Input
          id="name"
          name="name"
          defaultValue={values.name}
          required
          maxLength={TEMPLATE_NAME_MAX_LENGTH}
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={describedBy("name", "name-hint")}
          placeholder="Dues reminder"
        />
        <FieldHint id="name-hint">Only officers see the name. It must be unique in this organization.</FieldHint>
        <FieldError id="name" message={errors.name} />
      </div>

      <div className="space-y-2">
        <Label htmlFor="subject">Subject</Label>
        <Input
          id="subject"
          name="subject"
          value={subject}
          onChange={(event) => setSubject(event.currentTarget.value)}
          required
          maxLength={TEMPLATE_SUBJECT_MAX_LENGTH}
          aria-invalid={errors.subject ? true : undefined}
          aria-describedby={describedBy("subject", "merge-fields-hint")}
          placeholder="Your {{level}} membership"
        />
        <FieldError id="subject" message={errors.subject} />
      </div>

      <div className="space-y-2">
        <Label htmlFor="body">Email text</Label>
        <Textarea
          id="body"
          name="body"
          value={body}
          onChange={(event) => setBody(event.currentTarget.value)}
          required
          rows={10}
          maxLength={TEMPLATE_BODY_MAX_LENGTH}
          aria-invalid={errors.body ? true : undefined}
          aria-describedby={describedBy("body", "merge-fields-hint")}
          placeholder={"Hi {{name}},\n\nYour {{level}} membership ends on {{expiry}}. Dues: {{amount}}."}
        />
        <FieldError id="body" message={errors.body} />
      </div>

      <div id="merge-fields-hint" className="space-y-1 text-xs text-muted-foreground">
        <p>Plain text. Merge fields are filled in for each member:</p>
        <ul className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
          {MERGE_FIELDS.map((field) => (
            <li key={field}>
              <code className="font-mono text-foreground">{mergeFieldToken(field)}</code> {MERGE_FIELD_LABELS[field].label}
            </li>
          ))}
        </ul>
      </div>

      <div className="space-y-2">
        <h2 className="text-sm font-medium">Preview with example values</h2>
        {unknown.length > 0 && (
          <p className="text-sm text-destructive">{unknownMergeFieldMessage(unknown)}</p>
        )}
        <EmailPreview
          label="Preview of the email"
          subject={preview.subject || "(no subject)"}
          text={preview.text || "(no text)"}
          meta={[{ label: "To", value: "ana.sample@example.com" }]}
        />
      </div>

      <FormActions>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : templateId === null ? "Create template" : "Save changes"}
        </Button>
        <Button asChild variant="outline">
          <Link href={`/o/${slug}/templates`}>Cancel</Link>
        </Button>
      </FormActions>
    </form>
  );
}
