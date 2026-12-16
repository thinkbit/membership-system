import { CommunicationsLoadError } from "@/lib/communications";
import { segmentFromJson, type Segment, type SegmentMember } from "@/lib/domain/announcement";
import { requireUser } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

/**
 * MEM-09-2: reads for announcements. RLS decides what the caller sees: owners and admins (and
 * platform admins) read every announcement of the org; members read only sent announcements they
 * received, through their own announcement_recipients rows. Failed reads throw
 * CommunicationsLoadError so the page's error.tsx shows a plain message.
 */

export type Announcement = {
  id: string;
  subject: string;
  body: string;
  segment: Segment;
  sentAt: string | null;
  recipientCount: number | null;
  createdAt: string;
};

const COLUMNS = "id, subject, body, segment, sent_at, recipient_count, created_at";

type Row = {
  id: string;
  subject: string;
  body: string;
  segment: unknown;
  sent_at: string | null;
  recipient_count: number | null;
  created_at: string;
};

function toAnnouncement(row: Row): Announcement {
  return {
    id: row.id,
    subject: row.subject,
    body: row.body,
    segment: segmentFromJson(row.segment),
    sentAt: row.sent_at,
    recipientCount: row.recipient_count,
    createdAt: row.created_at,
  };
}

/** How many sent announcements the sent log shows. */
export const SENT_LOG_LIMIT = 100;

/** Drafts (newest first) and the sent log (latest sent first) of the org. */
export async function getAnnouncements(orgId: string): Promise<{ drafts: Announcement[]; sent: Announcement[] }> {
  const supabase = await createClient();
  const [drafts, sent] = await Promise.all([
    supabase.from("announcements").select(COLUMNS).eq("org_id", orgId).is("sent_at", null).order("created_at", { ascending: false }),
    supabase
      .from("announcements")
      .select(COLUMNS)
      .eq("org_id", orgId)
      .not("sent_at", "is", null)
      .order("sent_at", { ascending: false })
      .limit(SENT_LOG_LIMIT),
  ]);
  if (drafts.error) throw new CommunicationsLoadError(drafts.error.code);
  if (sent.error) throw new CommunicationsLoadError(sent.error.code);
  return { drafts: (drafts.data ?? []).map(toAnnouncement), sent: (sent.data ?? []).map(toAnnouncement) };
}

/** One announcement of the org, or null. */
export async function getAnnouncement(orgId: string, id: string): Promise<Announcement | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("announcements").select(COLUMNS).eq("org_id", orgId).eq("id", id).maybeSingle();
  if (error) throw new CommunicationsLoadError(error.code);
  return data ? toAnnouncement(data) : null;
}

const MEMBER_PAGE = 1000;
const MEMBER_MAX = 50_000;

/**
 * Status, level and batch of every member of the org (no names or addresses), for the live
 * recipient count. Read in pages of 1,000 so large orgs are counted in full.
 */
export async function getSegmentMembers(orgId: string): Promise<SegmentMember[]> {
  const supabase = await createClient();
  const members: SegmentMember[] = [];
  for (let from = 0; from < MEMBER_MAX; from += MEMBER_PAGE) {
    const { data, error } = await supabase
      .from("members")
      .select("id, status, level_id, batch")
      .eq("org_id", orgId)
      .order("id")
      .range(from, from + MEMBER_PAGE - 1);
    if (error) throw new CommunicationsLoadError(error.code);
    for (const m of data ?? []) members.push({ status: m.status, levelId: m.level_id, batch: m.batch });
    if (!data || data.length < MEMBER_PAGE) break;
  }
  return members;
}

/** Distinct batches of the members, sorted, for the batch picker. */
export function batchOptions(members: readonly SegmentMember[]): string[] {
  const seen = new Map<string, string>();
  for (const m of members) {
    const batch = m.batch?.trim();
    if (batch && !seen.has(batch.toLowerCase())) seen.set(batch.toLowerCase(), batch);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}

export type MyAnnouncement = {
  announcementId: string;
  orgName: string;
  subject: string;
  text: string;
  sentAt: string;
};

/** How many announcements the member portal lists. */
export const MY_ANNOUNCEMENTS_LIMIT = 50;

/**
 * Sent announcements the signed-in user received (as any of their member records), newest first,
 * as rendered for them. Drafts never have recipient rows, so they never show here.
 */
export async function getMyAnnouncements(): Promise<MyAnnouncement[]> {
  const user = await requireUser();
  const supabase = await createClient();
  const { data: mine, error: membersError } = await supabase.from("members").select("id, org_id").eq("profile_id", user.id);
  if (membersError) throw new CommunicationsLoadError(membersError.code);
  if (!mine || mine.length === 0) return [];

  const { data: rows, error } = await supabase
    .from("announcement_recipients")
    .select("announcement_id, org_id, subject, text, created_at")
    .in(
      "member_id",
      mine.map((m) => m.id),
    )
    .order("created_at", { ascending: false })
    .limit(MY_ANNOUNCEMENTS_LIMIT);
  if (error) throw new CommunicationsLoadError(error.code);
  if (!rows || rows.length === 0) return [];

  const { data: orgs, error: orgsError } = await supabase
    .from("organizations")
    .select("id, name")
    .in("id", [...new Set(rows.map((r) => r.org_id))]);
  if (orgsError) throw new CommunicationsLoadError(orgsError.code);
  const names = new Map((orgs ?? []).map((o) => [o.id, o.name]));

  return rows.map((r) => ({
    announcementId: r.announcement_id,
    orgName: names.get(r.org_id) ?? "Your organization",
    subject: r.subject,
    text: r.text,
    sentAt: r.created_at,
  }));
}
