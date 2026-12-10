import type { Metadata } from "next";
import { forbidden, notFound } from "next/navigation";
import { z } from "zod";

import { DeleteFieldForm } from "@/app/(app)/o/[slug]/fields/delete-field-form";
import { FieldForm } from "@/app/(app)/o/[slug]/fields/field-form";
import { Separator } from "@/components/ui/separator";
import { getOrgCustomField } from "@/lib/custom-fields";
import { canManageCustomFields, CUSTOM_FIELD_TYPES } from "@/lib/domain/custom-field";
import { getOrganizationBySlug } from "@/lib/orgs";

export const metadata: Metadata = { title: "Edit join form field" };

export default async function EditCustomFieldPage({ params }: PageProps<"/o/[slug]/fields/[fieldId]/edit">) {
  const { slug, fieldId } = await params;
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canManageCustomFields(org.access)) forbidden();
  if (!z.uuid().safeParse(fieldId).success) notFound();

  // Throws CustomFieldsLoadError on a failed read; fields/error.tsx shows it with a retry button.
  const field = await getOrgCustomField(org.id, fieldId);
  if (!field) notFound();
  const isFile = field.field_type === "file";

  return (
    <div className="mx-auto w-full max-w-2xl space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight break-words">Edit {field.label}</h1>
        <p className="text-sm text-muted-foreground">A join form field of {org.name}.</p>
      </div>
      <FieldForm
        slug={org.slug}
        fieldId={field.id}
        initialValues={{
          label: field.label,
          fieldType: field.field_type,
          required: field.required,
          options: field.options.join("\n"),
        }}
        disabledTypes={{
          types: isFile ? CUSTOM_FIELD_TYPES.filter((type) => type !== "file") : ["file"],
          reason: isFile
            ? "A file field keeps its type, so uploaded files stay with it. Add a new field for other answers."
            : "A field cannot become a file field. Add a new file field instead.",
        }}
      />
      <Separator />
      <section aria-labelledby="delete-heading" className="space-y-2">
        <h2 id="delete-heading" className="text-sm font-medium">
          Delete field
        </h2>
        <p className="text-sm text-muted-foreground">
          The join page stops asking it. Answers already given stay saved with past applications and members.
        </p>
        <DeleteFieldForm slug={org.slug} fieldId={field.id} fieldLabel={field.label} />
      </section>
    </div>
  );
}
