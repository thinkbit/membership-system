import type { Metadata } from "next";
import { forbidden, notFound } from "next/navigation";

import { FieldForm } from "@/app/(app)/o/[slug]/fields/field-form";
import { FormAlert } from "@/components/form-alert";
import { getOrgCustomFields } from "@/lib/custom-fields";
import {
  canManageCustomFields,
  MAX_CUSTOM_FIELDS,
  MAX_FILE_FIELDS,
  TOO_MANY_FIELDS_MESSAGE,
} from "@/lib/domain/custom-field";
import { getOrganizationBySlug } from "@/lib/orgs";

export const metadata: Metadata = { title: "Add join form field" };

export default async function NewCustomFieldPage({ params }: PageProps<"/o/[slug]/fields/new">) {
  const { slug } = await params;
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canManageCustomFields(org.access)) forbidden();

  // Throws CustomFieldsLoadError on a failed read; fields/error.tsx shows it with a retry button.
  const fields = await getOrgCustomFields(org.id);
  const fileFieldsFull = fields.filter((field) => field.field_type === "file").length >= MAX_FILE_FIELDS;

  return (
    <div className="mx-auto w-full max-w-2xl space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Add join form field</h1>
        <p className="text-sm text-muted-foreground">A question for people joining {org.name}.</p>
      </div>
      {fields.length >= MAX_CUSTOM_FIELDS ? (
        <FormAlert>{TOO_MANY_FIELDS_MESSAGE}</FormAlert>
      ) : (
        <FieldForm
          slug={org.slug}
          fieldId={null}
          initialValues={{ label: "", fieldType: "text", required: false, options: "" }}
          disabledTypes={
            fileFieldsFull
              ? { types: ["file"], reason: `This organization already has ${MAX_FILE_FIELDS} file fields, the most allowed.` }
              : undefined
          }
        />
      )}
    </div>
  );
}
