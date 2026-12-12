import type { Metadata } from "next";
import { forbidden, notFound } from "next/navigation";

import { LevelForm } from "@/app/(app)/o/[slug]/levels/level-form";
import { Page, PageHeader } from "@/components/page";
import { canManageLevels } from "@/lib/domain/membership-level";
import { getOrganizationBySlug } from "@/lib/orgs";

export const metadata: Metadata = { title: "Create membership level" };

export default async function NewLevelPage({ params }: PageProps<"/o/[slug]/levels/new">) {
  const { slug } = await params;
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canManageLevels(org.access)) forbidden();

  return (
    <Page width="form">
      <PageHeader
        breadcrumbs={[{ label: "Membership levels", href: `/o/${org.slug}/levels` }, { label: "Create level" }]}
        title="Create membership level"
        description={`Set the dues, billing period, member limit and approval rule for a level of ${org.name}.`}
      />
      <LevelForm
        slug={org.slug}
        levelId={null}
        initialValues={{ name: "", description: "", dues: "", period: "year", approval: "auto", maxMembers: "" }}
      />
    </Page>
  );
}
