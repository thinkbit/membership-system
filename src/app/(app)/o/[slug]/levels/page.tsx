import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertCircle, ArrowDown, ArrowUp, ExternalLink, Layers, Pencil, Plus, RotateCw } from "lucide-react";

import { moveLevel } from "@/app/(app)/o/[slug]/levels/actions";
import { EmptyState } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  canManageLevels,
  formatLevelDues,
  formatMaxMembers,
  isLevelFull,
  LEVEL_APPROVAL_LABELS,
  LEVEL_PERIOD_LABELS,
} from "@/lib/domain/membership-level";
import { formatPhp } from "@/lib/domain/money";
import { getLevelSeatCounts, getOrgLevels, LevelsLoadError, type Level } from "@/lib/levels";
import { getOrganizationBySlug } from "@/lib/orgs";

export const metadata: Metadata = { title: "Membership levels" };

const SAVED_MESSAGES: Record<string, string> = {
  created: "Level created.",
  updated: "Level saved.",
  archived: "Level archived. It no longer shows on the join page; members on it keep it.",
  restored: "Level restored. It shows on the join page again.",
  moved: "Order saved. The join page lists levels in this order.",
};

const ERROR_MESSAGES: Record<string, string> = {
  order: "We could not change the order. Please try again.",
  forbidden: "Only owners and admins can change membership levels.",
};

async function loadLevels(orgId: string, { officerView }: { officerView: boolean }) {
  try {
    // Officers (and read-only platform admins) see every level; members only the ones on offer.
    const levels = await getOrgLevels(orgId, { activeOnly: !officerView });
    const seats = officerView
      ? await getLevelSeatCounts(
          orgId,
          levels.map((level) => level.id),
        )
      : new Map<string, number>();
    return { ok: true as const, levels, seats };
  } catch (error) {
    if (error instanceof LevelsLoadError) return { ok: false as const };
    throw error;
  }
}

export default async function LevelsPage({ params, searchParams }: PageProps<"/o/[slug]/levels">) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();

  const canManage = canManageLevels(org.access);
  const isOfficerView = org.access !== "member";
  const result = await loadLevels(org.id, { officerView: isOfficerView });
  const saved = typeof query.saved === "string" ? SAVED_MESSAGES[query.saved] : undefined;
  const actionError = typeof query.error === "string" ? ERROR_MESSAGES[query.error] : undefined;
  const createHref = `/o/${org.slug}/levels/new`;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">Membership levels</h1>
          <p className="text-sm text-muted-foreground">
            {canManage
              ? `Dues, billing period, member limit and approval rules for ${org.name}. The join page lists active levels in this order.`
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
              <Link href={createHref}>
                <Plus aria-hidden="true" />
                Create level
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
      {actionError && (
        <p
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {actionError}
        </p>
      )}

      {!result.ok ? (
        <div
          role="alert"
          className="flex flex-col items-start gap-3 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm sm:flex-row sm:items-center"
        >
          <AlertCircle aria-hidden="true" className="size-5 shrink-0 text-destructive" />
          <div className="flex-1 space-y-1">
            <p className="font-medium text-destructive">We could not load the membership levels.</p>
            <p className="text-muted-foreground">Check your connection, then try again.</p>
          </div>
          <Button asChild variant="outline">
            <Link href={`/o/${org.slug}/levels`}>
              <RotateCw aria-hidden="true" />
              Try again
            </Link>
          </Button>
        </div>
      ) : result.levels.length === 0 ? (
        <EmptyState
          icon={Layers}
          title="No membership levels yet"
          description={
            canManage
              ? "Create a level so people can join: set its dues, billing period, member limit and approval rule."
              : "This organization has not set up any levels yet."
          }
          action={
            canManage ? (
              <Button asChild>
                <Link href={createHref}>
                  <Plus aria-hidden="true" />
                  Create level
                </Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <LevelSections
          levels={result.levels}
          seats={result.seats}
          slug={org.slug}
          orgName={org.name}
          canManage={canManage}
          isOfficerView={isOfficerView}
        />
      )}
    </div>
  );
}

type SectionsProps = {
  levels: Level[];
  seats: Map<string, number>;
  slug: string;
  orgName: string;
  canManage: boolean;
  isOfficerView: boolean;
};

function LevelSections({ levels, seats, slug, orgName, canManage, isOfficerView }: SectionsProps) {
  const active = levels.filter((level) => level.active);
  const archived = levels.filter((level) => !level.active);

  return (
    <div className="space-y-8">
      {active.length === 0 ? (
        <EmptyState
          icon={Layers}
          title="No active levels"
          description="Every level is archived, so nobody can join right now. Restore a level or create a new one."
          action={
            canManage ? (
              <Button asChild>
                <Link href={`/o/${slug}/levels/new`}>
                  <Plus aria-hidden="true" />
                  Create level
                </Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <LevelTable
          caption={`Active membership levels of ${orgName}, in join page order`}
          levels={active}
          seats={seats}
          slug={slug}
          canManage={canManage}
          isOfficerView={isOfficerView}
          orderable={canManage && active.length > 1}
        />
      )}

      {isOfficerView && archived.length > 0 && (
        <section aria-labelledby="archived-heading" className="space-y-3">
          <div className="space-y-1">
            <h2 id="archived-heading" className="text-lg font-semibold">
              Archived levels
            </h2>
            <p className="text-sm text-muted-foreground">
              Hidden from the join page and level pickers. Members on them keep them. Open a level to restore it.
            </p>
          </div>
          <LevelTable
            caption={`Archived membership levels of ${orgName}`}
            levels={archived}
            seats={seats}
            slug={slug}
            canManage={canManage}
            isOfficerView={isOfficerView}
            orderable={false}
          />
        </section>
      )}
    </div>
  );
}

type TableProps = {
  caption: string;
  levels: Level[];
  seats: Map<string, number>;
  slug: string;
  canManage: boolean;
  isOfficerView: boolean;
  orderable: boolean;
};

function LevelTable({ caption, levels, seats, slug, canManage, isOfficerView, orderable }: TableProps) {
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <table className="w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground uppercase">
          <tr>
            {orderable && (
              <th scope="col" className="w-0 px-2 py-3 font-medium">
                Order
              </th>
            )}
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
            <th scope="col" className="hidden px-4 py-3 font-medium sm:table-cell">
              Members
            </th>
            {canManage && (
              <th scope="col" className="px-4 py-3">
                <span className="sr-only">Actions</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody className="divide-y">
          {levels.map((level, index) => {
            const taken = seats.get(level.id);
            const full = taken !== undefined && isLevelFull(level.max_members, taken);
            return (
              <tr key={level.id} className={level.active ? undefined : "text-muted-foreground"}>
                {orderable && (
                  <td className="px-2 py-2">
                    <div className="flex items-center">
                      <form action={moveLevel.bind(null, slug, level.id, "up")}>
                        <Button
                          type="submit"
                          variant="ghost"
                          size="icon"
                          disabled={index === 0}
                          aria-label={`Move ${level.name} up`}
                        >
                          <ArrowUp aria-hidden="true" />
                        </Button>
                      </form>
                      <form action={moveLevel.bind(null, slug, level.id, "down")}>
                        <Button
                          type="submit"
                          variant="ghost"
                          size="icon"
                          disabled={index === levels.length - 1}
                          aria-label={`Move ${level.name} down`}
                        >
                          <ArrowDown aria-hidden="true" />
                        </Button>
                      </form>
                    </div>
                  </td>
                )}
                <th scope="row" className="px-4 py-3 text-left font-medium">
                  <span className="flex flex-wrap items-center gap-2">
                    {level.name}
                    {!level.active && <Badge variant="outline">Archived</Badge>}
                    {level.active && full && <Badge variant="secondary">Full</Badge>}
                  </span>
                  <span className="block text-xs font-normal text-muted-foreground md:hidden">
                    {LEVEL_PERIOD_LABELS[level.period]} · {LEVEL_APPROVAL_LABELS[level.approval]}
                  </span>
                  <span className="block text-xs font-normal text-muted-foreground sm:hidden">
                    {formatMaxMembers(level.max_members)}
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
                <td className="hidden px-4 py-3 whitespace-nowrap tabular-nums sm:table-cell">
                  {isOfficerView && taken !== undefined
                    ? level.max_members === null
                      ? `${taken} (no limit)`
                      : `${taken} of ${level.max_members}`
                    : formatMaxMembers(level.max_members)}
                </td>
                {canManage && (
                  <td className="px-4 py-3 text-right">
                    <Button asChild variant="ghost" size="icon" aria-label={`Edit ${level.name}`}>
                      <Link href={`/o/${slug}/levels/${level.id}/edit`}>
                        <Pencil aria-hidden="true" />
                      </Link>
                    </Button>
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
