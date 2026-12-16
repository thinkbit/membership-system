import { z } from "zod";

import { findUnknownMergeFields, unknownMergeFieldMessage } from "@/lib/domain/email-template";
import { MEMBER_STATUS_LABELS, MEMBER_STATUSES, type MemberStatus } from "@/lib/domain/member-status";

/**
 * MEM-09-2: announcements to a segment of members. A segment picks members by level, status and
 * batch. The database sends with the same rule (keep both in sync):
 *   segmentStatuses  <-> membership.announcement_segment_statuses(jsonb)
 *   matchesSegment   <-> membership.segment_member_ids(org, jsonb)
 * The recipient count shown before sending is countSegment() over the org's members.
 */

export type Segment = {
  /** Empty: every level. */
  levelIds: string[];
  /** Empty: every status except rejected and archived. */
  statuses: MemberStatus[];
  /** Null: every batch. Compared trimmed and case-insensitively. */
  batch: string | null;
};

export const EMPTY_SEGMENT: Segment = { levelIds: [], statuses: [], batch: null };

/** Statuses an announcement can be sent to; with none picked, all of these. */
export const SEGMENT_STATUSES = MEMBER_STATUSES.filter(
  (status) => status !== "rejected" && status !== "archived",
) as readonly MemberStatus[];

export const SEGMENT_BATCH_MAX_LENGTH = 40;
export const SEGMENT_MAX_LEVELS = 100;

/** The statuses a segment includes. */
export function segmentStatuses(segment: Segment): readonly MemberStatus[] {
  return segment.statuses.length > 0 ? segment.statuses : SEGMENT_STATUSES;
}

function normalizeBatch(batch: string | null | undefined): string | null {
  const value = batch?.trim().toLowerCase();
  return value ? value : null;
}

export type SegmentMember = { status: MemberStatus; levelId: string; batch: string | null };

/** True when a member is in the segment (level, status and batch all match). */
export function matchesSegment(member: SegmentMember, segment: Segment): boolean {
  if (!segmentStatuses(segment).includes(member.status)) return false;
  if (segment.levelIds.length > 0 && !segment.levelIds.includes(member.levelId)) return false;
  const batch = normalizeBatch(segment.batch);
  return batch === null || normalizeBatch(member.batch) === batch;
}

/** How many members the segment reaches: the recipient count shown before sending. */
export function countSegment(members: readonly SegmentMember[], segment: Segment): number {
  return members.reduce((n, member) => (matchesSegment(member, segment) ? n + 1 : n), 0);
}

/** The jsonb stored in announcements.segment. */
export function segmentToJson(segment: Segment): { level_ids: string[]; statuses: MemberStatus[]; batch: string | null } {
  return { level_ids: segment.levelIds, statuses: segment.statuses, batch: segment.batch };
}

const uuid = z.uuid();

/** Reads announcements.segment back; anything unexpected is dropped (never trusted for display). */
export function segmentFromJson(value: unknown): Segment {
  const obj = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const levelIds = Array.isArray(obj.level_ids)
    ? obj.level_ids.filter((id): id is string => uuid.safeParse(id).success)
    : [];
  const statuses = Array.isArray(obj.statuses)
    ? obj.statuses.filter((s): s is MemberStatus => (MEMBER_STATUSES as readonly unknown[]).includes(s))
    : [];
  const batch = typeof obj.batch === "string" && obj.batch.trim() ? obj.batch.trim() : null;
  return { levelIds, statuses, batch };
}

/** "Levels: Regular, Gold · Statuses: Active · Batch: 2010", or "All current members". */
export function describeSegment(segment: Segment, levelNames: ReadonlyMap<string, string>): string {
  const parts: string[] = [];
  if (segment.levelIds.length > 0) {
    const names = segment.levelIds.map((id) => levelNames.get(id) ?? "Unknown level");
    parts.push(`${names.length === 1 ? "Level" : "Levels"}: ${names.join(", ")}`);
  }
  if (segment.statuses.length > 0) {
    const labels = segment.statuses.map((s) => MEMBER_STATUS_LABELS[s]);
    parts.push(`${labels.length === 1 ? "Status" : "Statuses"}: ${labels.join(", ")}`);
  }
  if (segment.batch) parts.push(`Batch: ${segment.batch}`);
  return parts.length > 0 ? parts.join(" · ") : "All current members";
}

// ---------------------------------------------------------------------------------------------
// Form input
// ---------------------------------------------------------------------------------------------

export const ANNOUNCEMENT_SUBJECT_MAX_LENGTH = 200;
export const ANNOUNCEMENT_BODY_MAX_LENGTH = 10000;

export type AnnouncementField = "subject" | "body" | "levelIds" | "statuses" | "batch";
export type AnnouncementFieldErrors = Partial<Record<AnnouncementField, string>>;
export type AnnouncementInput = { subject: string; body: string; segment: Segment };

const schema = z.object({
  subject: z
    .string()
    .trim()
    .min(1, "Enter a subject.")
    .max(ANNOUNCEMENT_SUBJECT_MAX_LENGTH, `Use at most ${ANNOUNCEMENT_SUBJECT_MAX_LENGTH} characters.`)
    .refine((value) => !/[\r\n]/.test(value), "The subject must be one line."),
  body: z
    .string()
    .transform((value) => value.replace(/\r\n?/g, "\n"))
    .pipe(
      z
        .string()
        .trim()
        .min(1, "Enter the announcement text.")
        .max(ANNOUNCEMENT_BODY_MAX_LENGTH, `Use at most ${ANNOUNCEMENT_BODY_MAX_LENGTH.toLocaleString("en-PH")} characters.`),
    ),
  levelIds: z
    .array(z.uuid("Choose levels from the list."))
    .max(SEGMENT_MAX_LEVELS, "Choose fewer levels.")
    .transform((ids) => [...new Set(ids)]),
  statuses: z
    .array(z.enum(SEGMENT_STATUSES as [MemberStatus, ...MemberStatus[]], { error: "Choose statuses from the list." }))
    .transform((s) => SEGMENT_STATUSES.filter((status) => s.includes(status))),
  batch: z
    .string()
    .trim()
    .max(SEGMENT_BATCH_MAX_LENGTH, `Use at most ${SEGMENT_BATCH_MAX_LENGTH} characters.`)
    .transform((value) => (value ? value : null)),
});

/**
 * Validates an announcement form on the server: subject, text (only known merge fields) and the
 * segment. Level ids are only checked for shape here; the caller checks they belong to the org.
 */
export function parseAnnouncementInput(values: {
  subject: unknown;
  body: unknown;
  levelIds: unknown;
  statuses: unknown;
  batch: unknown;
}): { ok: true; data: AnnouncementInput } | { ok: false; errors: AnnouncementFieldErrors } {
  const parsed = schema.safeParse({
    subject: typeof values.subject === "string" ? values.subject : "",
    body: typeof values.body === "string" ? values.body : "",
    levelIds: Array.isArray(values.levelIds) ? values.levelIds : [],
    statuses: Array.isArray(values.statuses) ? values.statuses : [],
    batch: typeof values.batch === "string" ? values.batch : "",
  });
  const errors: AnnouncementFieldErrors = {};
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const field = issue.path[0] as AnnouncementField;
      errors[field] ??= issue.message;
    }
    return { ok: false, errors };
  }
  for (const field of ["subject", "body"] as const) {
    const unknown = findUnknownMergeFields(parsed.data[field]);
    if (unknown.length > 0) errors[field] = unknownMergeFieldMessage(unknown);
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const { subject, body, levelIds, statuses, batch } = parsed.data;
  return { ok: true, data: { subject, body, segment: { levelIds, statuses, batch } } };
}

/** "3 members", "1 member", "No members". */
export function recipientLabel(count: number): string {
  if (count === 0) return "No members";
  return `${count.toLocaleString("en-PH")} ${count === 1 ? "member" : "members"}`;
}
