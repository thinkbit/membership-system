import type { Metadata } from "next";
import { forbidden, notFound } from "next/navigation";
import { z } from "zod";

import { ArchiveLevelForm } from "@/app/(app)/o/[slug]/levels/archive-level-form";
import { LevelForm } from "@/app/(app)/o/[slug]/levels/level-form";
import { Page, PageHeader, PageSection } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { canManageLevels, duesInputValue } from "@/lib/domain/membership-level";
import { getOrgLevel } from "@/lib/levels";
import { getOrganizationBySlug } from "@/lib/orgs";

export const metadata: Metadata = { title: "Edit membership level" };

export default async function EditLevelPage({ params }: PageProps<"/o/[slug]/levels/[levelId]/edit">) {
  const { slug, levelId } = await params;
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canManageLevels(org.access)) forbidden();
  if (!z.uuid().safeParse(levelId).success) notFound();

  // Throws LevelsLoadError on a failed read; levels/error.tsx shows it with a retry button.
  const level = await getOrgLevel(org.id, levelId);
  if (!level) notFound();
  const archived = !level.active;

  return (
    <Page width="form">
      <PageHeader
        breadcrumbs={[{ label: "Membership levels", href: `/o/${org.slug}/levels` }, { label: level.name }]}
        title={`Edit ${level.name}`}
        badges={archived ? <Badge variant="outline">Archived</Badge> : undefined}
        description={`A membership level of ${org.name}.`}
      />
      <LevelForm
        slug={org.slug}
        levelId={level.id}
        initialValues={{
          name: level.name,
          description: level.description ?? "",
          dues: duesInputValue(level.dues_centavos),
          period: level.period,
          approval: level.approval,
          maxMembers: level.max_members === null ? "" : String(level.max_members),
        }}
      />
      <Separator />
      <PageSection
        id="archive"
        title={archived ? "Restore level" : "Archive level"}
        description={
          archived
            ? "Restoring offers this level again on the join page and in level pickers."
            : "Archived levels are hidden from the join page and level pickers. Members already on this level keep it. Levels are never deleted, so their history stays intact."
        }
      >
        <ArchiveLevelForm slug={org.slug} levelId={level.id} levelName={level.name} archive={!archived} />
      </PageSection>
    </Page>
  );
}
