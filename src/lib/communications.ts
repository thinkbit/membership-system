import { OUTBOX_PAGE_SIZE, type OutboxStatus } from "@/lib/domain/outbox";
import { createClient } from "@/lib/supabase/server";
import type { Json, Tables } from "@/lib/supabase/types";

/**
 * MEM-09: reads for the communications pages (templates, outbox). RLS decides what the caller
 * sees: templates for owners/admins (platform admins read), outbox rows for owners/admins and
 * platform admins. Every function throws CommunicationsLoadError on a failed read so the page's
 * error.tsx shows a plain message; none of them returns database details.
 */
export class CommunicationsLoadError extends Error {
  constructor(public readonly code: string | undefined) {
    super("Could not load communications data.");
    this.name = "CommunicationsLoadError";
  }
}

export type EmailTemplate = Pick<Tables<"email_templates">, "id" | "name" | "subject" | "body" | "updated_at">;

const TEMPLATE_COLUMNS = "id, name, subject, body, updated_at";

/** The org's templates by name. */
export async function getEmailTemplates(orgId: string): Promise<EmailTemplate[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("email_templates")
    .select(TEMPLATE_COLUMNS)
    .eq("org_id", orgId)
    .order("name");
  if (error) throw new CommunicationsLoadError(error.code);
  return data ?? [];
}

/** One template of the org, or null when it does not exist (or RLS hides it). */
export async function getEmailTemplate(orgId: string, templateId: string): Promise<EmailTemplate | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("email_templates")
    .select(TEMPLATE_COLUMNS)
    .eq("org_id", orgId)
    .eq("id", templateId)
    .maybeSingle();
  if (error) throw new CommunicationsLoadError(error.code);
  return data;
}

export type MemberOption = { id: string; fullName: string; memberNo: string | null; email: string };

/** How many members the "send to a member" picker lists. */
export const MEMBER_OPTIONS_LIMIT = 1000;

/** Members a template can be sent to (everyone except rejected applicants), by name. */
export async function getMemberOptions(orgId: string): Promise<MemberOption[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("members")
    .select("id, full_name, member_no, email")
    .eq("org_id", orgId)
    .neq("status", "rejected")
    .order("full_name")
    .limit(MEMBER_OPTIONS_LIMIT);
  if (error) throw new CommunicationsLoadError(error.code);
  return (data ?? []).map((m) => ({ id: m.id, fullName: m.full_name, memberNo: m.member_no, email: m.email }));
}

export type OutboxRow = {
  id: string;
  toEmail: string;
  template: string;
  payload: Json;
  status: OutboxStatus;
  sentAt: string | null;
  createdAt: string;
};

const OUTBOX_COLUMNS = "id, to_email, template, payload, status, sent_at, created_at";

function toOutboxRow(row: Pick<Tables<"outbox">, "id" | "to_email" | "template" | "payload" | "status" | "sent_at" | "created_at">): OutboxRow {
  return {
    id: row.id,
    toEmail: row.to_email,
    template: row.template,
    payload: row.payload,
    status: row.status,
    sentAt: row.sent_at,
    createdAt: row.created_at,
  };
}

/** Characters that have a meaning in a PostgREST `ilike` pattern or filter list. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_,()*]/g, (c) => `\\${c}`);
}

export type OutboxFilters = { status: OutboxStatus | null; recipient: string; page: number };

/** One page of the org's outbox, newest first, with the total for the pager. */
export async function getOutboxPage(
  orgId: string,
  filters: OutboxFilters,
): Promise<{ rows: OutboxRow[]; total: number }> {
  const supabase = await createClient();
  const from = (filters.page - 1) * OUTBOX_PAGE_SIZE;
  let query = supabase
    .from("outbox")
    .select(OUTBOX_COLUMNS, { count: "exact" })
    .eq("org_id", orgId)
    .order("created_at", { ascending: false })
    .order("id")
    .range(from, from + OUTBOX_PAGE_SIZE - 1);
  if (filters.status) query = query.eq("status", filters.status);
  if (filters.recipient) query = query.ilike("to_email", `%${escapeLike(filters.recipient)}%`);
  const { data, error, count } = await query;
  // PGRST103: a page past the end (e.g. an old link); show it as empty instead of an error.
  if (error?.code === "PGRST103") return { rows: [], total: count ?? 0 };
  if (error) throw new CommunicationsLoadError(error.code);
  return { rows: (data ?? []).map(toOutboxRow), total: count ?? 0 };
}

/** One outbox row of the org, or null. */
export async function getOutboxRow(orgId: string, id: string): Promise<OutboxRow | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("outbox")
    .select(OUTBOX_COLUMNS)
    .eq("org_id", orgId)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new CommunicationsLoadError(error.code);
  return data ? toOutboxRow(data) : null;
}
