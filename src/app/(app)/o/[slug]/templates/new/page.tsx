import type { Metadata } from "next";
import { forbidden, notFound } from "next/navigation";

import { TemplateForm } from "@/app/(app)/o/[slug]/templates/template-form";
import { Page, PageHeader } from "@/components/page";
import { canManageCommunications } from "@/lib/domain/email-template";
import { getOrganizationBySlug } from "@/lib/orgs";

export const metadata: Metadata = { title: "Create email template" };

export default async function NewTemplatePage({ params }: PageProps<"/o/[slug]/templates/new">) {
  const { slug } = await params;
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canManageCommunications(org.access)) forbidden();

  return (
    <Page width="form">
      <PageHeader
        breadcrumbs={[{ label: "Email templates", href: `/o/${org.slug}/templates` }, { label: "Create template" }]}
        title="Create email template"
        description={`A reusable email for members of ${org.name}. Merge fields are filled in for each member.`}
      />
      <TemplateForm slug={org.slug} templateId={null} initialValues={{ name: "", subject: "", body: "" }} />
    </Page>
  );
}
