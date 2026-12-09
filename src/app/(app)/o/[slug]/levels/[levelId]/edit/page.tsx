import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";

import { DeleteLevelForm } from "@/app/(app)/o/[slug]/levels/delete-level-form";
import { LevelForm } from "@/app/(app)/o/[slug]/levels/level-form";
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

  const level = await getOrgLevel(org.id, levelId);
  if (!level) notFound();

  return (
    <div className="mx-auto w-full max-w-2xl space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Edit {level.name}</h1>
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
          active: level.active,
        }}
      />
      <Separator />
      <section aria-labelledby="delete-heading" className="space-y-2">
        <h2 id="delete-heading" className="text-sm font-medium">
          Delete level
        </h2>
        <p className="text-sm text-muted-foreground">
          Only possible while no member or application uses it. Otherwise untick Active to hide it from the join page.
        </p>
        <DeleteLevelForm slug={org.slug} levelId={level.id} levelName={level.name} />
      </section>
    </div>
  );
}
