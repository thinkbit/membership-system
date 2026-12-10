import type { Metadata } from "next";
import Link from "next/link";
import { BookUser, ChevronRight } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { getPublicDirectoryOrgs } from "@/lib/member-directory";

export const metadata: Metadata = { title: "Member directory", robots: { index: false, follow: false } };

/**
 * Public directory index (MEM-08-5): the clubs that have turned their member directory on. Each
 * club's own page lists only members who opted in, with only the details they chose.
 */
export default async function DirectoryIndexPage() {
  const orgs = await getPublicDirectoryOrgs();

  return (
    <div className="mx-auto w-full max-w-2xl space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Member directories</h1>
        <p className="text-sm text-muted-foreground">
          Clubs that publish a directory of their members. Only members who chose to be listed appear.
        </p>
      </div>

      {orgs.length === 0 ? (
        <EmptyState
          icon={BookUser}
          title="No public directories yet"
          description="No club has turned on its member directory."
        />
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {orgs.map((org) => (
            <li key={org.slug}>
              <Link
                href={`/o/${org.slug}/directory`}
                className="flex min-h-11 items-center justify-between gap-3 px-4 py-3 text-sm font-medium outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <span className="min-w-0 break-words">{org.name}</span>
                <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
