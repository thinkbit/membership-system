import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ExternalLink, Layers, Pencil, Plus } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  canManageLevels,
  formatLevelDues,
  LEVEL_APPROVAL_LABELS,
  LEVEL_PERIOD_LABELS,
} from "@/lib/domain/membership-level";
import { formatPhp } from "@/lib/domain/money";
import { getOrgLevels } from "@/lib/levels";
import { getOrganizationBySlug } from "@/lib/orgs";

export const metadata: Metadata = { title: "Membership levels" };

const SAVED_MESSAGES: Record<string, string> = {
  created: "Level created.",
  updated: "Level saved.",
  deleted: "Level deleted.",
};

export default async function LevelsPage({ params, searchParams }: PageProps<"/o/[slug]/levels">) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();

  const canManage = canManageLevels(org.access);
  // Officers (and read-only platform admins) see every level; members only the ones on offer.
  const isOfficerView = org.access !== "member";
  const levels = await getOrgLevels(org.id, { activeOnly: !isOfficerView });
  const saved = typeof query.saved === "string" ? SAVED_MESSAGES[query.saved] : undefined;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">Membership levels</h1>
          <p className="text-sm text-muted-foreground">
            {canManage
              ? `Dues, billing period and approval rules for ${org.name}.`
              : `Levels offered by ${org.name}. Only owners and admins can change them.`}
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button asChild variant="outline">
            <Link href={`/apply/${org.slug}`}>
              <ExternalLink aria-hidden="true" />
              Public join page
            </Link>
          </Button>
          {canManage && (
            <Button asChild>
              <Link href={`/o/${org.slug}/levels/new`}>
                <Plus aria-hidden="true" />
                New level
              </Link>
            </Button>
          )}
        </div>
      </div>

      {saved && (
        <p role="status" className="rounded-md border bg-accent px-3 py-2 text-sm text-accent-foreground">
          {saved}
        </p>
      )}

      {levels.length === 0 ? (
        <EmptyState
          icon={Layers}
          title="No membership levels yet"
          description={
            canManage
              ? "Add a level so people can join: set its dues, billing period and approval rule."
              : "This organization has not set up any levels yet."
          }
          action={
            canManage ? (
              <Button asChild>
                <Link href={`/o/${org.slug}/levels/new`}>New level</Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm">
            <caption className="sr-only">Membership levels of {org.name}</caption>
            <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground uppercase">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">
                  Level
                </th>
                <th scope="col" className="px-4 py-3 text-right font-medium">
                  Dues
                </th>
                <th scope="col" className="hidden px-4 py-3 font-medium md:table-cell">
                  Period
                </th>
                <th scope="col" className="hidden px-4 py-3 font-medium md:table-cell">
                  Approval
                </th>
                {isOfficerView && (
                  <th scope="col" className="px-4 py-3 font-medium">
                    Status
                  </th>
                )}
                {canManage && (
                  <th scope="col" className="px-4 py-3">
                    <span className="sr-only">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y">
              {levels.map((level) => (
                <tr key={level.id} className={level.active ? undefined : "text-muted-foreground"}>
                  <th scope="row" className="px-4 py-3 text-left font-medium">
                    {level.name}
                    <span className="block text-xs font-normal text-muted-foreground md:hidden">
                      {LEVEL_PERIOD_LABELS[level.period]} · {LEVEL_APPROVAL_LABELS[level.approval]}
                    </span>
                    {level.description && (
                      <span className="hidden text-xs font-normal text-muted-foreground md:block">
                        {level.description}
                      </span>
                    )}
                  </th>
                  <td
                    className="px-4 py-3 text-right whitespace-nowrap tabular-nums"
                    title={formatLevelDues(level.dues_centavos, level.period)}
                  >
                    {formatPhp(level.dues_centavos)}
                  </td>
                  <td className="hidden px-4 py-3 md:table-cell">{LEVEL_PERIOD_LABELS[level.period]}</td>
                  <td className="hidden px-4 py-3 md:table-cell">{LEVEL_APPROVAL_LABELS[level.approval]}</td>
                  {isOfficerView && (
                    <td className="px-4 py-3">
                      <Badge variant={level.active ? "secondary" : "outline"}>
                        {level.active ? "Active" : "Inactive"}
                      </Badge>
                    </td>
                  )}
                  {canManage && (
                    <td className="px-4 py-3 text-right">
                      <Button asChild variant="ghost" size="icon" aria-label={`Edit ${level.name}`}>
                        <Link href={`/o/${org.slug}/levels/${level.id}/edit`}>
                          <Pencil aria-hidden="true" />
                        </Link>
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
