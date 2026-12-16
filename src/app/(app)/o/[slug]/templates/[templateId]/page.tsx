import type { Metadata } from "next";
import { forbidden, notFound } from "next/navigation";
import { z } from "zod";

import { DeleteTemplateForm } from "@/app/(app)/o/[slug]/templates/delete-template-form";
import { SendTemplateForm } from "@/app/(app)/o/[slug]/templates/send-template-form";
import { TemplateForm } from "@/app/(app)/o/[slug]/templates/template-form";
import { Page, PageHeader, PageSection } from "@/components/page";
import { Separator } from "@/components/ui/separator";
import { getEmailTemplate, getMemberOptions, MEMBER_OPTIONS_LIMIT } from "@/lib/communications";
import { canManageCommunications } from "@/lib/domain/email-template";
import { getOrganizationBySlug } from "@/lib/orgs";

export const metadata: Metadata = { title: "Edit email template" };

/** Edit a template, queue it for one member, or delete it. Owners and admins only. */
export default async function EditTemplatePage({ params }: PageProps<"/o/[slug]/templates/[templateId]">) {
  const { slug, templateId } = await params;
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canManageCommunications(org.access)) forbidden();
  if (!z.uuid().safeParse(templateId).success) notFound();

  // A failed read throws; templates/error.tsx shows it with a "Try again" button.
  const [template, members] = await Promise.all([getEmailTemplate(org.id, templateId), getMemberOptions(org.id)]);
  if (!template) notFound();

  return (
    <Page width="form">
      <PageHeader
        breadcrumbs={[{ label: "Email templates", href: `/o/${org.slug}/templates` }, { label: template.name }]}
        title={`Edit ${template.name}`}
        description="Change the template, queue it for a member, or delete it."
      />
      <TemplateForm
        slug={org.slug}
        templateId={template.id}
        initialValues={{ name: template.name, subject: template.subject, body: template.body }}
      />
      <Separator />
      <PageSection
        id="send"
        title="Queue for a member"
        description="Fills in the merge fields from the member's record and adds one email to the outbox. Save your changes first: the saved template is used. No real email is sent."
      >
        {members.length === 0 ? (
          <p className="text-sm text-muted-foreground">This organization has no members to email yet.</p>
        ) : (
          <SendTemplateForm slug={org.slug} templateId={template.id} members={members} />
        )}
        {members.length >= MEMBER_OPTIONS_LIMIT && (
          <p className="text-sm text-muted-foreground">
            Showing the first {MEMBER_OPTIONS_LIMIT.toLocaleString("en-PH")} members by name.
          </p>
        )}
      </PageSection>
      <Separator />
      <PageSection id="delete" title="Delete template" description="Deleting cannot be undone.">
        <DeleteTemplateForm slug={org.slug} templateId={template.id} name={template.name} />
      </PageSection>
    </Page>
  );
}
