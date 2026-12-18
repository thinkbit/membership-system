import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";

import { DirectoryResults } from "@/components/member-directory/directory-results";
import { DirectorySearchForm } from "@/components/member-directory/directory-search-form";
import { Notice } from "@/components/notice";
import { OrgBanner } from "@/components/org-banner";
import { Page, PageHeader } from "@/components/page";
import { Button } from "@/components/ui/button";
import { parseDirectoryQuery } from "@/lib/domain/member-directory";
import { getPublicDirectory } from "@/lib/member-directory";
import { getOrgLogoUrl } from "@/lib/org-logo";
import { getPublicOrganization } from "@/lib/public-org";
import { checkRateLimit, RATE_LIMITED_MESSAGE } from "@/lib/rate-limit";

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

  // MEM-SEC: searches, filters and further pages count against 10 requests per network per
  // minute, so the directory cannot be scraped quickly. The plain first page is not counted.
  if (isDirectorySearch(query) && !(await checkRateLimit("directory_search", await headers()))) {
    const org = await getPublicOrganization(slug);
    if (!org) notFound();
    return (
      <Page>
        <OrgBanner name={org.name} logoUrl={await getOrgLogoUrl(org.logoPath)} color={org.primaryColor} />
        <PageHeader title="Member directory" />
        <Notice
          tone="warning"
          title="Too many searches"
          action={
            <Button asChild variant="outline">
              <Link href={`/o/${org.slug}/directory`}>Back to the directory</Link>
            </Button>
          }
        >
          {RATE_LIMITED_MESSAGE}
        </Notice>
      </Page>
    );
  }

  const result = await getPublicDirectory(slug, query);
  if (!result) notFound();
  const { org, page } = result;
  const basePath = `/o/${org.slug}/directory`;

  return (
    <Page>
      <OrgBanner name={org.name} logoUrl={await getOrgLogoUrl(org.logoPath)} color={org.primaryColor} />
      <PageHeader
        title="Member directory"
        description={`Members of ${org.name} who chose to be listed, with the details they chose to share.`}
      />
      <DirectorySearchForm action={basePath} query={query} levels={page.levels} batches={page.batches} />
      <DirectoryResults page={page} query={query} basePath={basePath} />
    </Page>
  );
}

/** A search, a filter or a page after the first: the requests the rate limit counts. */
function isDirectorySearch(query: { search: string; levelId: string | null; batch: string; page: number }): boolean {
  return query.search !== "" || query.levelId !== null || query.batch !== "" || query.page > 1;
}
