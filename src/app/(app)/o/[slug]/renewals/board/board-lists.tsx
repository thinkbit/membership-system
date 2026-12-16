import { CalendarClock, Hourglass, UserX, type LucideIcon } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { TextLink } from "@/components/text-link";
import { formatPhp } from "@/lib/domain/money";
import { formatPlainDate } from "@/lib/domain/plain-date";
import {
  BOARD_EMPTY_MESSAGES,
  BOARD_SEGMENT_TITLES,
  BOARD_SEGMENTS,
  type BoardLists,
  type BoardRow,
  type BoardSegment,
} from "@/lib/domain/renewals-board";

import { BoardReminderForm } from "./board-reminder-form";

const SEGMENT_ICONS: Record<BoardSegment, LucideIcon> = { due: CalendarClock, grace: Hourglass, lapsed: UserX };

function segmentDescription(segment: BoardSegment, today: string): string {
  switch (segment) {
    case "due":
      return "Active members whose membership ends from today, by expiry date.";
    case "grace":
      return "Expired members who have not paid yet.";
    case "lapsed":
      return `Members whose grace period ended in ${formatPlainDate(today).replace(/^\d+ /, "")}.`;
  }
}

/**
 * The three board lists (MEM-07-5): side by side from `lg`, stacked on phones. Each list is a
 * region named by its heading, which carries the count, so the count stays with its list at 375 px.
 */
export function RenewalsBoardLists({
  lists,
  today,
  slug,
  canSend,
}: {
  lists: BoardLists;
  today: string;
  slug: string;
  canSend: boolean;
}) {
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      {BOARD_SEGMENTS.map((segment) => (
        <BoardList key={segment} segment={segment} rows={lists[segment]} today={today} slug={slug} canSend={canSend} />
      ))}
    </div>
  );
}

function BoardList({
  segment,
  rows,
  today,
  slug,
  canSend,
}: {
  segment: BoardSegment;
  rows: BoardRow[];
  today: string;
  slug: string;
  canSend: boolean;
}) {
  const headingId = `board-${segment}-heading`;
  const count = rows.length.toLocaleString("en-PH");
  return (
    <section aria-labelledby={headingId} className="min-w-0 space-y-3 rounded-xl border bg-muted/30 p-4">
      <div className="space-y-1">
        <h2 id={headingId} className="flex flex-wrap items-center gap-2 text-lg font-semibold">
          <span className="break-words">{BOARD_SEGMENT_TITLES[segment]}</span>
          <span className="rounded-full bg-primary px-2.5 py-0.5 text-sm font-semibold text-primary-foreground tabular-nums">
            {count}
            <span className="sr-only"> {rows.length === 1 ? "member" : "members"}</span>
          </span>
        </h2>
        <p className="text-sm text-muted-foreground">{segmentDescription(segment, today)}</p>
      </div>

      {canSend && <BoardReminderForm slug={slug} segment={segment} count={rows.length} />}

      {rows.length === 0 ? (
        <EmptyState
          icon={SEGMENT_ICONS[segment]}
          headingLevel="h3"
          title="No members"
          description={BOARD_EMPTY_MESSAGES[segment]}
          className="px-4 py-8"
        />
      ) : (
        <ul aria-labelledby={headingId} className="space-y-3">
          {rows.map((row) => (
            <BoardItem key={row.memberId} row={row} segment={segment} slug={slug} />
          ))}
        </ul>
      )}
    </section>
  );
}

function BoardItem({ row, segment, slug }: { row: BoardRow; segment: BoardSegment; slug: string }) {
  const nameId = `board-${segment}-${row.memberId}`;
  return (
    <li aria-labelledby={nameId} className="space-y-2 rounded-lg border bg-card p-3 text-sm">
      <h3 id={nameId} className="font-semibold break-words">
        <TextLink href={`/o/${slug}/members/${row.memberId}`}>{row.fullName}</TextLink>
      </h3>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
        <div>
          <dt className="text-muted-foreground">Member no.</dt>
          <dd className="break-words">{row.memberNo ?? "—"}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Level</dt>
          <dd className="break-words">{row.levelName}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{segment === "due" ? "Expires on" : "Expired on"}</dt>
          <dd>{formatPlainDate(row.expiresOn)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Open amount</dt>
          <dd className="tabular-nums">{formatPhp(row.openAmountCentavos)}</dd>
        </div>
      </dl>
    </li>
  );
}
