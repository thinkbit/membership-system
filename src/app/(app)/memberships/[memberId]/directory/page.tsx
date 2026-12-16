import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { EyeOff, Settings2, Users } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { DirectoryResults } from "@/components/member-directory/directory-results";
import { DirectorySearchForm } from "@/components/member-directory/directory-search-form";
import { Notice } from "@/components/notice";
import { Page, PageHeader } from "@/components/page";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/lib/auth/session";
import { parseDirectoryQuery } from "@/lib/domain/member-directory";
import { getMemberDirectory, getMyDirectorySettings } from "@/lib/member-directory";

export const metadata: Metadata = { title: "Member directory" };

/**
 * The members-only directory of one of the caller's memberships (MEM-08-5): opted-in members in
 * good standing of that org, with only the values each chose (email and phone included when
 * chosen). Someone else's or a malformed member id shows 404. Read fresh on every request, so a
 * member who opts out is gone on the next page load.
 */
export default async function MemberDirectoryPage({ params, searchParams }: PageProps<"/memberships/[memberId]/directory">) {
  await requireUser();
  const [{ memberId }, rawQuery] = await Promise.all([params, searchParams]);
  const settings = await getMyDirectorySettings(memberId);
  if (!settings) notFound();
  const { membership } = settings;
  const query = parseDirectoryQuery(rawQuery);
  const view = await getMemberDirectory(membership, query);
  const basePath = `/memberships/${membership.memberId}/directory`;
  const settingsHref = `${basePath}/settings`;

  return (
    <Page width="wide">
      <PageHeader
        breadcrumbs={[
          { label: "Dashboard", href: "/" },
          { label: membership.orgName, href: `/memberships/${membership.memberId}` },
          { label: "Member directory" },
        ]}
        title="Member directory"
        description={<span className="break-words">Members of {membership.orgName} who chose to be listed.</span>}
        actions={
          <Button asChild variant="outline" className="h-11 sm:h-9">
            <Link href={settingsHref}>
              <Settings2 aria-hidden="true" />
              Your directory settings
            </Link>
          </Button>
        }
      />

      <Notice tone="info" role="none">
        {settings.optIn
          ? "You are listed in this directory. Change what others see in your directory settings."
          : "You are not listed in this directory. Others cannot see you until you opt in."}
      </Notice>

      {view.kind === "off" && (
        <EmptyState
          icon={EyeOff}
          title="The directory is turned off"
          description={`${membership.orgName} has not turned on its member directory. You can still choose your settings now; they apply once it is on.`}
        />
      )}

      {view.kind === "not_in_good_standing" && (
        <EmptyState
          icon={Users}
          title="For members in good standing"
          description="The member directory opens once your membership is active. Check your open invoices on the membership page."
        />
      )}

      {view.kind === "ok" && (
        <>
          <DirectorySearchForm action={basePath} query={query} levels={view.page.levels} batches={view.page.batches} />
          <DirectoryResults page={view.page} query={query} basePath={basePath} />
        </>
      )}
    </Page>
  );
}
