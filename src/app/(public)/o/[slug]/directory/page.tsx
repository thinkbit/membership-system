import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { DirectoryResults } from "@/components/member-directory/directory-results";
import { DirectorySearchForm } from "@/components/member-directory/directory-search-form";
import { OrgBanner } from "@/components/org-banner";
import { parseDirectoryQuery } from "@/lib/domain/member-directory";
import { getPublicDirectory } from "@/lib/member-directory";
import { getOrgLogoUrl } from "@/lib/org-logo";

// Member names must not end up in search engines: the directory is for people who look a club up.
export const metadata: Metadata = { title: "Member directory", robots: { index: false, follow: false } };

/**
 * A club's public member directory (MEM-08-5, no sign-in). 404 unless the club has turned its
 * directory on. Lists only opted-in members in good standing with only the details they chose,
 * read through membership.public_directory(): never email or phone.
 */
export default async function PublicDirectoryPage({ params, searchParams }: PageProps<"/o/[slug]/directory">) {
  const [{ slug }, rawQuery] = await Promise.all([params, searchParams]);
  const query = parseDirectoryQuery(rawQuery);
  const result = await getPublicDirectory(slug, query);
  if (!result) notFound();
  const { org, page } = result;
  const basePath = `/o/${org.slug}/directory`;

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <OrgBanner name={org.name} logoUrl={getOrgLogoUrl(org.logoPath)} color={org.primaryColor} />
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Member directory</h1>
        <p className="text-sm text-muted-foreground">
          Members of {org.name} who chose to be listed, with the details they chose to share.
        </p>
      </div>
      <DirectorySearchForm action={basePath} query={query} levels={page.levels} batches={page.batches} />
      <DirectoryResults page={page} query={query} basePath={basePath} />
    </div>
  );
}
