import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { FileText, Plus } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Notice } from "@/components/notice";
import { Page, PageHeader } from "@/components/page";
import { TextLink } from "@/components/text-link";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getEmailTemplates } from "@/lib/communications";
import { canManageCommunications, usedMergeFields } from "@/lib/domain/email-template";
import { formatManilaDateTime } from "@/lib/domain/outbox";
import { getOrganizationBySlug } from "@/lib/orgs";

export const metadata: Metadata = { title: "Email templates" };

const SAVED_MESSAGES: Record<string, string> = {
  created: "Template created.",
  updated: "Template saved.",
  deleted: "Template deleted.",
};

/**
 * Email templates of the org (MEM-09-1): owners and admins only (everyone else gets 403).
 * Loading and error states: loading.tsx and error.tsx.
 */
export default async function TemplatesPage({ params, searchParams }: PageProps<"/o/[slug]/templates">) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canManageCommunications(org.access)) forbidden();

  const templates = await getEmailTemplates(org.id);
  const saved = typeof query.saved === "string" ? SAVED_MESSAGES[query.saved] : undefined;
  const createButton = (
    <Button asChild>
      <Link href={`/o/${org.slug}/templates/new`}>
        <Plus aria-hidden="true" />
        Create template
      </Link>
    </Button>
  );

  return (
    <Page>
      <PageHeader
        title="Email templates"
        description="Reusable emails with merge fields for the member's name, level, expiry date and amount due. Emails are queued in the outbox and never sent for real."
        actions={templates.length > 0 ? createButton : undefined}
      />
      {saved && <Notice tone="success">{saved}</Notice>}

      {templates.length === 0 ? (
        <EmptyState
          icon={FileText}
          title="No email templates yet"
          description="Create a template once, then queue it for any member with their details filled in."
          action={createButton}
        />
      ) : (
        <Table label="Email templates">
          <TableCaption>Email templates of {org.name}</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Subject</TableHead>
              <TableHead className="hidden md:table-cell">Merge fields</TableHead>
              <TableHead className="hidden md:table-cell">Last changed</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {templates.map((template) => {
              const fields = usedMergeFields(`${template.subject}\n${template.body}`);
              return (
                <TableRow key={template.id}>
                  <TableHead scope="row" className="whitespace-normal break-words">
                    <TextLink href={`/o/${org.slug}/templates/${template.id}`}>{template.name}</TextLink>
                  </TableHead>
                  <TableCell className="whitespace-normal break-words">{template.subject}</TableCell>
                  <TableCell className="hidden md:table-cell">
                    {fields.length === 0 ? "None" : fields.map((field) => `{{${field}}}`).join(", ")}
                  </TableCell>
                  <TableCell className="hidden md:table-cell">{formatManilaDateTime(template.updated_at)}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </Page>
  );
}
