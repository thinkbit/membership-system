import type { Metadata } from "next";
import { forbidden, notFound } from "next/navigation";

import { FieldForm } from "@/app/(app)/o/[slug]/fields/field-form";
import { Notice } from "@/components/notice";
import { Page, PageHeader } from "@/components/page";
import { getOrgCustomFields } from "@/lib/custom-fields";
import {
  canManageCustomFields,
  MAX_CUSTOM_FIELDS,
  MAX_FILE_FIELDS,
  TOO_MANY_FIELDS_MESSAGE,
} from "@/lib/domain/custom-field";
import { getOrganizationBySlug } from "@/lib/orgs";

export const metadata: Metadata = { title: "Create join form field" };

export default async function NewCustomFieldPage({ params }: PageProps<"/o/[slug]/fields/new">) {
  const { slug } = await params;
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canManageCustomFields(org.access)) forbidden();

  // Throws CustomFieldsLoadError on a failed read; fields/error.tsx shows it with a retry button.
  const fields = await getOrgCustomFields(org.id);
  const fileFieldsFull = fields.filter((field) => field.field_type === "file").length >= MAX_FILE_FIELDS;

  return (
    <Page width="form">
      <PageHeader
        breadcrumbs={[{ label: "Join form fields", href: `/o/${org.slug}/fields` }, { label: "Create field" }]}
        title="Create join form field"
        description={`A question for people joining ${org.name}.`}
      />
      {fields.length >= MAX_CUSTOM_FIELDS ? (
        <Notice tone="error">{TOO_MANY_FIELDS_MESSAGE}</Notice>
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
    </Page>
  );
}
