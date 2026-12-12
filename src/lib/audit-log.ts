import { AUDIT_PAGE_SIZE, encodeAuditCursor, type AuditCursor } from "@/lib/domain/audit-log";
import { createClient } from "@/lib/supabase/server";
import type { FunctionReturns } from "@/lib/supabase/types";

export type AuditEntry = FunctionReturns<"list_audit_log">[number];

export type AuditPage = {
  entries: AuditEntry[];
  /** Cursor for the next (older) page, or null on the last page. */
  olderCursor: string | null;
};

/** Thrown when the audit log cannot be read. The page shows its error state. */
export class AuditLogLoadError extends Error {
  constructor(public readonly code: string | undefined) {
    super("Could not load the audit log.");
    this.name = "AuditLogLoadError";
  }
}

/**
 * One page of the org's audit log, newest first (MEM-02-5). membership.list_audit_log() checks
 * on the database that the caller is the owner (42501 otherwise); the page checks it first too.
 */
export async function getAuditPage(orgId: string, cursor: AuditCursor | null): Promise<AuditPage> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("list_audit_log", {
    org: orgId,
    max_rows: AUDIT_PAGE_SIZE + 1,
    before_created_at: cursor?.createdAt ?? null,
    before_id: cursor?.id ?? null,
  });
  if (error || !data) throw new AuditLogLoadError(error?.code);

  const entries = data.slice(0, AUDIT_PAGE_SIZE);
  const last = entries.at(-1);
  return {
    entries,
    olderCursor: data.length > AUDIT_PAGE_SIZE && last ? encodeAuditCursor({ createdAt: last.created_at, id: last.id }) : null,
  };
}
