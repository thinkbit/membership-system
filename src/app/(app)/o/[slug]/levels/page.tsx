import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ExternalLink, Layers, Pencil, Plus, RotateCw } from "lucide-react";

import { MoveLevelButtons } from "@/app/(app)/o/[slug]/levels/move-level-buttons";
import { Amount } from "@/components/dues/amount";
import { EmptyState } from "@/components/empty-state";
import { Notice } from "@/components/notice";
import { Page, PageHeader, PageSection } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  canManageLevels,
  formatMaxMembers,
  isLevelFull,
  LEVEL_APPROVAL_LABELS,
  LEVEL_PERIOD_LABELS,
} from "@/lib/domain/membership-level";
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

/** "Order saved: Gold is now 1 of 3. …", so a screen reader user hears where the level went. */
function movedMessage(levels: Level[], levelId: string): string {
  const active = levels.filter((level) => level.active);
  const index = active.findIndex((level) => level.id === levelId);
  if (index === -1) return SAVED_MESSAGES.moved;
  return `Order saved: ${active[index].name} is now ${index + 1} of ${active.length}. The join page lists levels in this order.`;
}

type Moved = { levelId: string; direction: "up" | "down" } | null;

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
  const moved =
    query.saved === "moved" && typeof query.level === "string"
      ? { levelId: query.level, direction: query.dir === "down" ? ("down" as const) : ("up" as const) }
      : null;
  const saved =
    moved && result.ok
      ? movedMessage(result.levels, moved.levelId)
      : typeof query.saved === "string"
        ? SAVED_MESSAGES[query.saved]
        : undefined;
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
          moved={moved}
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
  moved: Moved;
};

function LevelSections({ levels, seats, slug, orgName, canManage, isOfficerView, moved }: SectionsProps) {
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
        <LevelList
          caption={`Active membership levels of ${orgName}, in join page order`}
          levels={active}
          seats={seats}
          slug={slug}
          canManage={canManage}
          isOfficerView={isOfficerView}
          orderable={canManage && active.length > 1}
          moved={moved}
        />
      )}

      {isOfficerView && archived.length > 0 && (
        <PageSection
          id="archived"
          title="Archived levels"
          description="Hidden from the join page and level pickers. Members on them keep them. Open a level to restore it."
        >
          <LevelList
            caption={`Archived membership levels of ${orgName}`}
            levels={archived}
            seats={seats}
            slug={slug}
            canManage={canManage}
            isOfficerView={isOfficerView}
            orderable={false}
            moved={null}
          />
        </PageSection>
      )}
    </div>
  );
}

type LevelListProps = {
  caption: string;
  levels: Level[];
  seats: Map<string, number>;
  slug: string;
  canManage: boolean;
  isOfficerView: boolean;
  orderable: boolean;
  moved: Moved;
};

/** "3 of 10" (officers, with a limit), "3 (no limit)", or the limit itself for members. */
function membersText(level: Level, taken: number | undefined, isOfficerView: boolean): string {
  if (!isOfficerView || taken === undefined) return formatMaxMembers(level.max_members);
  return level.max_members === null ? `${taken} (no limit)` : `${taken} of ${level.max_members}`;
}

function LevelBadges({ level, full }: { level: Level; full: boolean }) {
  return (
    <>
      {!level.active && <Badge variant="outline">Archived</Badge>}
      {level.active && full && <Badge variant="secondary">Full</Badge>}
    </>
  );
}

/**
 * Levels as cards on phones (readable at 375 px without sideways scrolling) and as a table from
 * `md` up (UI.md "Lists"). Order is changed with labelled move up / move down buttons.
 */
function LevelList({ caption, levels, seats, slug, canManage, isOfficerView, orderable, moved }: LevelListProps) {
  const rows = levels.map((level, index) => {
    const taken = seats.get(level.id);
    return {
      level,
      index,
      members: membersText(level, taken, isOfficerView),
      full: taken !== undefined && isLevelFull(level.max_members, taken),
      focusDirection: moved?.levelId === level.id ? moved.direction : undefined,
    };
  });

  return (
    <>
      <ul aria-label={caption} className="divide-y rounded-xl border bg-card text-card-foreground md:hidden">
        {rows.map(({ level, index, members, full, focusDirection }) => (
          <li key={level.id} className={level.active ? "space-y-2 px-4 py-3" : "space-y-2 px-4 py-3 text-muted-foreground"}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <p className="flex flex-wrap items-center gap-2 font-medium break-words">
                  {level.name}
                  <LevelBadges level={level} full={full} />
                </p>
                <p className="text-xs text-muted-foreground">
                  {LEVEL_PERIOD_LABELS[level.period]} · {LEVEL_APPROVAL_LABELS[level.approval]}
                </p>
                <p className="text-xs text-muted-foreground">Members: {members}</p>
                {level.description && <p className="text-xs break-words text-muted-foreground">{level.description}</p>}
              </div>
              <Amount centavos={level.dues_centavos} className="font-semibold" />
            </div>
            {(orderable || canManage) && (
              <div className="flex items-center justify-between gap-2">
                {orderable ? (
                  <MoveLevelButtons
                    slug={slug}
                    levelId={level.id}
                    levelName={level.name}
                    isFirst={index === 0}
                    isLast={index === levels.length - 1}
                    focusDirection={focusDirection}
                  />
                ) : (
                  <span />
                )}
                {canManage && (
                  <Button asChild variant="outline" className="min-h-11">
                    <Link href={`/o/${slug}/levels/${level.id}/edit`}>
                      <Pencil aria-hidden="true" />
                      Edit<span className="sr-only"> {level.name}</span>
                    </Link>
                  </Button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>

      <Table label={caption} containerClassName="hidden md:block">
        <TableCaption>{caption}</TableCaption>
        <TableHeader>
          <TableRow>
            {orderable && <TableHead className="w-0 px-2">Order</TableHead>}
            <TableHead>Level</TableHead>
            <TableHead className="text-right">Dues</TableHead>
            <TableHead>Period</TableHead>
            <TableHead>Approval</TableHead>
            <TableHead>Members</TableHead>
            {canManage && (
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map(({ level, index, members, full, focusDirection }) => (
            <TableRow key={level.id} className={level.active ? undefined : "text-muted-foreground"}>
              {orderable && (
                <TableCell className="px-2 py-2">
                  <MoveLevelButtons
                    slug={slug}
                    levelId={level.id}
                    levelName={level.name}
                    isFirst={index === 0}
                    isLast={index === levels.length - 1}
                    focusDirection={focusDirection}
                  />
                </TableCell>
              )}
              <TableHead scope="row" className={level.active ? undefined : "text-muted-foreground"}>
                <span className="flex flex-wrap items-center gap-2">
                  {level.name}
                  <LevelBadges level={level} full={full} />
                </span>
                {level.description && (
                  <span className="block text-xs font-normal text-muted-foreground">{level.description}</span>
                )}
              </TableHead>
              <TableCell className="text-right">
                <Amount centavos={level.dues_centavos} />
              </TableCell>
              <TableCell>{LEVEL_PERIOD_LABELS[level.period]}</TableCell>
              <TableCell>{LEVEL_APPROVAL_LABELS[level.approval]}</TableCell>
              <TableCell className="whitespace-nowrap tabular-nums">{members}</TableCell>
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
          ))}
        </TableBody>
      </Table>
    </>
  );
}
