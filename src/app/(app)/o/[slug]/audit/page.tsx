import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { ChevronLeft, ChevronRight, History } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { getAuditPage, type AuditEntry } from "@/lib/audit-log";
import {
  AUDIT_PAGE_SIZE,
  auditActionKind,
  auditActorLabel,
  auditChanges,
  canViewAuditLog,
  describeAuditAction,
  formatAuditTime,
  parseAuditCursor,
  type AuditChange,
} from "@/lib/domain/audit-log";
import { getOrganizationBySlug } from "@/lib/orgs";

export const metadata: Metadata = { title: "Audit log" };

const linkClass =
  "inline-flex items-center gap-1 rounded-md border bg-card px-3 py-1.5 text-sm font-medium outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50";

const KIND_VARIANT = { create: "default", update: "secondary", delete: "destructive", other: "outline" } as const;

/**
 * Audit log viewer (MEM-02-5): every officer action in the org, newest first, with who, what,
 * when and the before and after values. Owner only: admins, treasurers, members and platform
 * admins get HTTP 403 here (the database function allows the owner and platform admins).
 */
export default async function AuditLogPage({ params, searchParams }: PageProps<"/o/[slug]/audit">) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canViewAuditLog(org.access)) forbidden();

  const cursor = parseAuditCursor(query.before);
  const page = await getAuditPage(org.id, cursor);
  const basePath = `/o/${org.slug}/audit`;

  return (
    <div className="min-w-0 space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Audit log</h1>
        <p className="text-sm text-muted-foreground">
          Every change to levels, members, invoices, payments and officer roles in {org.name}, plus other officer
          actions, newest first. Times are Manila time. Entries can never be edited or deleted.
        </p>
      </div>

      {page.entries.length === 0 ? (
        <EmptyState
          icon={History}
          title={cursor ? "No older entries" : "Nothing logged yet"}
          description={
            cursor ? "You have reached the first entry of the audit log." : "Officer actions will appear here as they happen."
          }
          action={
            cursor ? (
              <Link href={basePath} className={linkClass}>
                Back to the newest entries
              </Link>
            ) : undefined
          }
        />
      ) : (
        <section aria-labelledby="audit-table-heading" className="space-y-3">
          <h2 id="audit-table-heading" className="sr-only">
            Audit entries
          </h2>
          {/* The table scrolls inside this box on small screens; the page itself never scrolls sideways. */}
          <div
            role="region"
            aria-label="Audit entries (scrolls sideways)"
            tabIndex={0}
            className="max-w-full overflow-x-auto rounded-xl border bg-card outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <table className="w-full min-w-[60rem] text-sm">
              <caption className="sr-only">
                Audit log of {org.name}, newest first: when, who, action, record, and the values before and after.
              </caption>
              <thead className="border-b bg-muted/50 text-left">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">
                    When
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Who
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Action
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Record
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Before
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    After
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {page.entries.map((entry) => (
                  <AuditRow key={entry.id} entry={entry} />
                ))}
              </tbody>
            </table>
          </div>

          <nav aria-label="Audit log pages" className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">
              {page.entries.length.toLocaleString("en-PH")} {page.entries.length === 1 ? "entry" : "entries"} on this page
              (up to {AUDIT_PAGE_SIZE}).
            </p>
            <div className="flex flex-wrap gap-2">
              {cursor && (
                <Link href={basePath} className={linkClass}>
                  <ChevronLeft aria-hidden="true" className="size-4" />
                  Newest entries
                </Link>
              )}
              {page.olderCursor && (
                <Link href={`${basePath}?before=${encodeURIComponent(page.olderCursor)}`} className={linkClass}>
                  Older entries
                  <ChevronRight aria-hidden="true" className="size-4" />
                </Link>
              )}
            </div>
          </nav>
        </section>
      )}
    </div>
  );
}

function AuditRow({ entry }: { entry: AuditEntry }) {
  const changes = auditChanges(entry.before, entry.after);
  const actor = auditActorLabel(entry);
  return (
    <tr className="align-top">
      <td className="px-3 py-2 whitespace-nowrap">
        <time dateTime={entry.created_at}>{formatAuditTime(entry.created_at)}</time>
      </td>
      <td className="max-w-48 px-3 py-2 break-words">
        <span className="font-medium">{actor}</span>
        {entry.actor_email && entry.actor_name && (
          <span className="block text-xs text-muted-foreground">{entry.actor_email}</span>
        )}
      </td>
      <td className="px-3 py-2">
        <Badge variant={KIND_VARIANT[auditActionKind(entry.action)]}>{describeAuditAction(entry.action)}</Badge>
        <span className="mt-1 block font-mono text-xs text-muted-foreground">{entry.action}</span>
      </td>
      <td className="max-w-48 px-3 py-2 break-words">{entry.target_label ?? "—"}</td>
      <td className="max-w-72 px-3 py-2">
        {entry.before === null && entry.after !== null ? (
          <span className="text-muted-foreground">New record</span>
        ) : (
          <ChangeList changes={changes} side="before" />
        )}
      </td>
      <td className="max-w-72 px-3 py-2">
        {entry.after === null && entry.before !== null ? (
          <span className="text-muted-foreground">Deleted</span>
        ) : (
          <ChangeList changes={changes} side="after" />
        )}
      </td>
    </tr>
  );
}

function ChangeList({ changes, side }: { changes: AuditChange[]; side: "before" | "after" }) {
  if (changes.length === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <dl className="space-y-1">
      {changes.map((change) => (
        <div key={change.field} className="break-words">
          <dt className="inline font-medium after:content-[':_']">{change.label}</dt>
          <dd className="inline text-muted-foreground">{change[side]}</dd>
        </div>
      ))}
    </dl>
  );
}
