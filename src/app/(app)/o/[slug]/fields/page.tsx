import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowDown, ArrowUp, ExternalLink, ListPlus, Pencil, Plus, ShieldAlert } from "lucide-react";

import { moveCustomField } from "@/app/(app)/o/[slug]/fields/actions";
import { EmptyState } from "@/components/empty-state";
import { FormAlert } from "@/components/form-alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { getOrgCustomFields, type CustomField } from "@/lib/custom-fields";
import {
  canManageCustomFields,
  CUSTOM_FIELD_TYPE_LABELS,
  isGovernmentIdLabel,
  MAX_CUSTOM_FIELDS,
  MAX_FILE_FIELDS,
} from "@/lib/domain/custom-field";
import { getOrganizationBySlug } from "@/lib/orgs";

export const metadata: Metadata = { title: "Join form fields" };

const SAVED_MESSAGES: Record<string, string> = {
  created: "Field added. It shows on the join page now.",
  updated: "Field saved.",
  deleted: "Field deleted. The join page no longer asks it.",
  moved: "Order saved. The join page asks the fields in this order.",
};

const ERROR_MESSAGES: Record<string, string> = {
  order: "We could not change the order. Please try again.",
};

function optionsSummary(options: string[]): string {
  const shown = options.slice(0, 4).join(", ");
  return options.length > 4 ? `${shown} and ${options.length - 4} more` : shown;
}

export default async function CustomFieldsPage({ params, searchParams }: PageProps<"/o/[slug]/fields">) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canManageCustomFields(org.access)) forbidden();

  // Throws CustomFieldsLoadError on a failed read; fields/error.tsx shows it with a retry button.
  const fields = await getOrgCustomFields(org.id);
  const saved = typeof query.saved === "string" ? SAVED_MESSAGES[query.saved] : undefined;
  const actionError = typeof query.error === "string" ? ERROR_MESSAGES[query.error] : undefined;
  const createHref = `/o/${org.slug}/fields/new`;
  const full = fields.length >= MAX_CUSTOM_FIELDS;
  const fileCount = fields.filter((field) => field.field_type === "file").length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">Join form fields</h1>
          <p className="text-sm text-muted-foreground">
            Extra questions {org.name} asks on its join page, after name and email, in this order.
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button asChild variant="outline" className="h-11 sm:h-9">
            <Link href={`/o/${org.slug}/join`}>
              <ExternalLink aria-hidden="true" />
              Public join page
            </Link>
          </Button>
          {!full && (
            <Button asChild className="h-11 sm:h-9">
              <Link href={createHref}>
                <Plus aria-hidden="true" />
                Add field
              </Link>
            </Button>
          )}
        </div>
      </div>

      {saved && (
        <p role="status" className="rounded-md border bg-accent px-3 py-2 text-sm text-accent-foreground">
          {saved}
        </p>
      )}
      {actionError && <FormAlert>{actionError}</FormAlert>}

      <div className="flex items-start gap-2 rounded-md border px-3 py-2 text-sm">
        <ShieldAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <p>
          <span className="font-medium">Government IDs are not collected.</span>{" "}
          <span className="text-muted-foreground">
            Labels such as TIN, SSS number, Passport no. or PhilHealth ID are blocked. Files applicants upload are
            private: only owners and admins of {org.name} can open them.
          </span>
        </p>
      </div>

      {fields.length === 0 ? (
        <EmptyState
          icon={ListPlus}
          title="No extra questions yet"
          description="The join page asks only for name, email, level and consent. Add text, choice, date or file fields to ask more."
          action={
            <Button asChild className="h-11 sm:h-9">
              <Link href={createHref}>
                <Plus aria-hidden="true" />
                Add field
              </Link>
            </Button>
          }
        />
      ) : (
        <>
          <FieldTable fields={fields} slug={org.slug} orgName={org.name} />
          <p className="text-sm text-muted-foreground">
            {fields.length} of {MAX_CUSTOM_FIELDS} fields · {fileCount} of {MAX_FILE_FIELDS} file fields.
            {full && " Delete a field to add another."}
          </p>
        </>
      )}
    </div>
  );
}

function FieldTable({ fields, slug, orgName }: { fields: CustomField[]; slug: string; orgName: string }) {
  const orderable = fields.length > 1;
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <table className="w-full text-sm">
        <caption className="sr-only">Join form fields of {orgName}, in the order the join page asks them</caption>
        <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground uppercase">
          <tr>
            {orderable && (
              <th scope="col" className="w-0 px-2 py-3 font-medium">
                Order
              </th>
            )}
            <th scope="col" className="px-4 py-3 font-medium">
              Label
            </th>
            <th scope="col" className="hidden px-4 py-3 font-medium sm:table-cell">
              Type
            </th>
            <th scope="col" className="hidden px-4 py-3 font-medium md:table-cell">
              Answer
            </th>
            <th scope="col" className="px-4 py-3">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {fields.map((field, index) => {
            const blocked = isGovernmentIdLabel(field.label);
            return (
              <tr key={field.id}>
                {orderable && (
                  <td className="px-2 py-2">
                    <div className="flex items-center">
                      <form action={moveCustomField.bind(null, slug, field.id, "up")}>
                        <Button
                          type="submit"
                          variant="ghost"
                          size="icon"
                          className="size-11 sm:size-9"
                          disabled={index === 0}
                          aria-label={`Move ${field.label} up`}
                        >
                          <ArrowUp aria-hidden="true" />
                        </Button>
                      </form>
                      <form action={moveCustomField.bind(null, slug, field.id, "down")}>
                        <Button
                          type="submit"
                          variant="ghost"
                          size="icon"
                          className="size-11 sm:size-9"
                          disabled={index === fields.length - 1}
                          aria-label={`Move ${field.label} down`}
                        >
                          <ArrowDown aria-hidden="true" />
                        </Button>
                      </form>
                    </div>
                  </td>
                )}
                <th scope="row" className="px-4 py-3 text-left font-medium">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="break-words">{field.label}</span>
                    {field.required ? <Badge variant="secondary">Required</Badge> : <Badge variant="outline">Optional</Badge>}
                    {blocked && <Badge variant="destructive">Hidden from join page</Badge>}
                  </span>
                  <span className="block text-xs font-normal text-muted-foreground sm:hidden">
                    {CUSTOM_FIELD_TYPE_LABELS[field.field_type]}
                  </span>
                  {field.field_type === "choice" && (
                    <span className="block text-xs font-normal text-muted-foreground md:hidden">
                      {optionsSummary(field.options)}
                    </span>
                  )}
                  {blocked && (
                    <span className="block text-xs font-normal text-muted-foreground">
                      This label asks for a government ID, which is not collected. Delete the field or rename it.
                    </span>
                  )}
                </th>
                <td className="hidden px-4 py-3 sm:table-cell">{CUSTOM_FIELD_TYPE_LABELS[field.field_type]}</td>
                <td className="hidden px-4 py-3 text-muted-foreground md:table-cell">
                  {field.field_type === "choice"
                    ? optionsSummary(field.options)
                    : field.field_type === "file"
                      ? "JPG, PNG, WebP or PDF, up to 5 MB"
                      : field.field_type === "date"
                        ? "A date"
                        : "Up to 500 characters"}
                </td>
                <td className="px-4 py-3 text-right">
                  <Button asChild variant="ghost" size="icon" className="size-11 sm:size-9">
                    <Link href={`/o/${slug}/fields/${field.id}/edit`}>
                      <Pencil aria-hidden="true" />
                      <span className="sr-only">Edit {field.label}</span>
                    </Link>
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
