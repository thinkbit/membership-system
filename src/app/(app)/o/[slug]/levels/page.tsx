import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowDown, ArrowUp, ExternalLink, Layers, Pencil, Plus, RotateCw } from "lucide-react";

import { moveLevel } from "@/app/(app)/o/[slug]/levels/actions";
import { EmptyState } from "@/components/empty-state";
import { Notice } from "@/components/notice";
import { Page, PageHeader, PageSection } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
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
    <Page>
      <PageHeader
        title="Membership levels"
        description={
          canManage
            ? `Dues, billing period, member limit and approval rules for ${org.name}. The join page lists active levels in this order.`
            : `Levels offered by ${org.name}. Only owners and admins can change them.`
        }
        actions={
          <>
            {canManage && (
              <Button asChild>
                <Link href={createHref}>
                  <Plus aria-hidden="true" />
                  Create level
                </Link>
              </Button>
            )}
            <Button asChild variant="outline">
              <Link href={`/apply/${org.slug}`}>
                <ExternalLink aria-hidden="true" />
                Public join page
              </Link>
            </Button>
          </>
        }
      />

      {saved && <Notice tone="success">{saved}</Notice>}
      {actionError && <Notice tone="error">{actionError}</Notice>}

      {!result.ok ? (
        <Notice
          tone="error"
          title="We could not load the membership levels."
          action={
            <Button asChild variant="outline">
              <Link href={`/o/${org.slug}/levels`}>
                <RotateCw aria-hidden="true" />
                Try again
              </Link>
            </Button>
          }
        >
          Check your connection, then try again.
        </Notice>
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
    </Page>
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
        <PageSection
          id="archived"
          title="Archived levels"
          description="Hidden from the join page and level pickers. Members on them keep them. Open a level to restore it."
        >
          <LevelTable
            caption={`Archived membership levels of ${orgName}`}
            levels={archived}
            seats={seats}
            slug={slug}
            canManage={canManage}
            isOfficerView={isOfficerView}
            orderable={false}
          />
        </PageSection>
      )}
    </div>
  );
}

type LevelTableProps = {
  caption: string;
  levels: Level[];
  seats: Map<string, number>;
  slug: string;
  canManage: boolean;
  isOfficerView: boolean;
  orderable: boolean;
};

function LevelTable({ caption, levels, seats, slug, canManage, isOfficerView, orderable }: LevelTableProps) {
  return (
    <Table label={caption}>
      <TableCaption>{caption}</TableCaption>
      <TableHeader>
        <TableRow>
          {orderable && <TableHead className="w-0 px-2">Order</TableHead>}
          <TableHead>Level</TableHead>
          <TableHead className="text-right">Dues</TableHead>
          <TableHead className="hidden md:table-cell">Period</TableHead>
          <TableHead className="hidden md:table-cell">Approval</TableHead>
          <TableHead className="hidden sm:table-cell">Members</TableHead>
          {canManage && (
            <TableHead>
              <span className="sr-only">Actions</span>
            </TableHead>
          )}
        </TableRow>
      </TableHeader>
      <TableBody>
          {levels.map((level, index) => {
            const taken = seats.get(level.id);
            const full = taken !== undefined && isLevelFull(level.max_members, taken);
            return (
              <TableRow key={level.id} className={level.active ? undefined : "text-muted-foreground"}>
                {orderable && (
                  <TableCell className="px-2 py-2">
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
                  </TableCell>
                )}
                <TableHead scope="row" className={level.active ? undefined : "text-muted-foreground"}>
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
                </TableHead>
                <TableCell
                  className="text-right whitespace-nowrap tabular-nums"
                  title={formatLevelDues(level.dues_centavos, level.period)}
                >
                  {formatPhp(level.dues_centavos)}
                </TableCell>
                <TableCell className="hidden md:table-cell">{LEVEL_PERIOD_LABELS[level.period]}</TableCell>
                <TableCell className="hidden md:table-cell">{LEVEL_APPROVAL_LABELS[level.approval]}</TableCell>
                <TableCell className="hidden whitespace-nowrap tabular-nums sm:table-cell">
                  {isOfficerView && taken !== undefined
                    ? level.max_members === null
                      ? `${taken} (no limit)`
                      : `${taken} of ${level.max_members}`
                    : formatMaxMembers(level.max_members)}
                </TableCell>
                {canManage && (
                  <TableCell className="text-right">
                    <Button asChild variant="ghost" size="icon" aria-label={`Edit ${level.name}`}>
                      <Link href={`/o/${slug}/levels/${level.id}/edit`}>
                        <Pencil aria-hidden="true" />
                      </Link>
                    </Button>
                  </TableCell>
                )}
              </TableRow>
            );
          })}
      </TableBody>
    </Table>
  );
}
