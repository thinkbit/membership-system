import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { LevelForm } from "@/app/(app)/o/[slug]/levels/level-form";
import { canManageLevels } from "@/lib/domain/membership-level";
import { getOrganizationBySlug } from "@/lib/orgs";

export const metadata: Metadata = { title: "New membership level" };

export default async function NewLevelPage({ params }: PageProps<"/o/[slug]/levels/new">) {
  const { slug } = await params;
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canManageLevels(org.access)) redirect("/forbidden");

  return (
    <div className="mx-auto w-full max-w-2xl space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">New membership level</h1>
        <p className="text-sm text-muted-foreground">For {org.name}.</p>
      </div>
      <LevelForm
        slug={org.slug}
        levelId={null}
        initialValues={{ name: "", description: "", dues: "", period: "year", approval: "auto", maxMembers: "" }}
      />
    </div>
  );
}
