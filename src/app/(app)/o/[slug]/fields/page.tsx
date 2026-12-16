import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ArrowDown, ArrowUp, ExternalLink, ListPlus, Pencil, Plus } from "lucide-react";

import { moveCustomField } from "@/app/(app)/o/[slug]/fields/actions";
import { EmptyState } from "@/components/empty-state";
import { Page, PageHeader } from "@/components/page";
import { Notice } from "@/components/notice";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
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
    <Page>
      <PageHeader
        title="Join form fields"
        description={`Extra questions ${org.name} asks on its join page, after name and email, in this order.`}
        actions={
          <>
            {!full && (
              <Button asChild className="h-11 sm:h-9">
                <Link href={createHref}>
                  <Plus aria-hidden="true" />
                  Create field
                </Link>
              </Button>
            )}
            <Button asChild variant="outline" className="h-11 sm:h-9">
              <Link href={`/o/${org.slug}/join`}>
                <ExternalLink aria-hidden="true" />
                Public join page
              </Link>
            </Button>
          </>
        }
      />

      {saved && <Notice tone="success">{saved}</Notice>}
      {actionError && <Notice tone="error">{actionError}</Notice>}

      <Notice tone="info" role="none" title="Government IDs are not collected.">
        Labels such as TIN, SSS number, Passport no. or PhilHealth ID are blocked. Files applicants upload are private:
        only owners and admins of {org.name} can open them.
      </Notice>

      {fields.length === 0 ? (
        <EmptyState
          icon={ListPlus}
          title="No extra questions yet"
          description="The join page asks only for name, email, level and consent. Create text, choice, date or file fields to ask more."
          action={
            <Button asChild className="h-11 sm:h-9">
              <Link href={createHref}>
                <Plus aria-hidden="true" />
                Create field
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
    </Page>
  );
}

function FieldTable({ fields, slug, orgName }: { fields: CustomField[]; slug: string; orgName: string }) {
  const orderable = fields.length > 1;
  return (
    <Table label={`Join form fields of ${orgName}`}>
      <TableCaption>Join form fields of {orgName}, in the order the join page asks them</TableCaption>
      <TableHeader>
        <TableRow>
          {orderable && <TableHead className="w-0 px-2">Order</TableHead>}
          <TableHead>Label</TableHead>
          <TableHead className="hidden sm:table-cell">Type</TableHead>
          <TableHead className="hidden md:table-cell">Answer</TableHead>
          <TableHead>
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
          {fields.map((field, index) => {
            const blocked = isGovernmentIdLabel(field.label);
            return (
              <TableRow key={field.id}>
                {orderable && (
                  <TableCell className="px-2 py-2">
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
                  </TableCell>
                )}
                <TableHead scope="row">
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
                </TableHead>
                <TableCell className="hidden sm:table-cell">{CUSTOM_FIELD_TYPE_LABELS[field.field_type]}</TableCell>
                <TableCell className="hidden text-muted-foreground md:table-cell">
                  {field.field_type === "choice"
                    ? optionsSummary(field.options)
                    : field.field_type === "file"
                      ? "JPG, PNG, WebP or PDF, up to 5 MB"
                      : field.field_type === "date"
                        ? "A date"
                        : "Up to 500 characters"}
                </TableCell>
                <TableCell className="text-right">
                  <Button asChild variant="ghost" size="icon" className="size-11 sm:size-9">
                    <Link href={`/o/${slug}/fields/${field.id}/edit`}>
                      <Pencil aria-hidden="true" />
                      <span className="sr-only">Edit {field.label}</span>
                    </Link>
                  </Button>
                </TableCell>
              </TableRow>
            );
          })}
      </TableBody>
    </Table>
  );
}
