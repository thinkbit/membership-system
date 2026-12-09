import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";

import { ArchiveLevelForm } from "@/app/(app)/o/[slug]/levels/archive-level-form";
import { LevelForm } from "@/app/(app)/o/[slug]/levels/level-form";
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
  if (!canManageLevels(org.access)) redirect("/forbidden");
  if (!z.uuid().safeParse(levelId).success) notFound();

  // Throws LevelsLoadError on a failed read; levels/error.tsx shows it with a retry button.
  const level = await getOrgLevel(org.id, levelId);
  if (!level) notFound();
  const archived = !level.active;

  return (
    <div className="mx-auto w-full max-w-2xl space-y-6">
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">Edit {level.name}</h1>
          {archived && <Badge variant="outline">Archived</Badge>}
        </div>
        <p className="text-sm text-muted-foreground">For {org.name}.</p>
      </div>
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
      <section aria-labelledby="archive-heading" className="space-y-2">
        <h2 id="archive-heading" className="text-sm font-medium">
          {archived ? "Restore level" : "Archive level"}
        </h2>
        <p className="text-sm text-muted-foreground">
          {archived
            ? "Restoring offers this level again on the join page and in level pickers."
            : "Archived levels are hidden from the join page and level pickers. Members already on this level keep it. Levels are never deleted, so their history stays intact."}
        </p>
        <ArchiveLevelForm slug={org.slug} levelId={level.id} levelName={level.name} archive={!archived} />
      </section>
    </div>
  );
}
