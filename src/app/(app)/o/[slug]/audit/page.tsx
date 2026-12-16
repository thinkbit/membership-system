import type { Metadata } from "next";
import Link from "next/link";
import { forbidden, notFound } from "next/navigation";
import { History } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Pagination } from "@/components/list";
import { Page, PageHeader, PageSection } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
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

const KIND_VARIANT = { create: "default", update: "secondary", delete: "destructive", other: "outline" } as const;

/**
 * Audit log viewer (MEM-02-5): every officer action in the org, newest first, with who, what,
 * when and the before and after values. Owner only: admins, treasurers, members and platform
 * admins get the 403 page here, before any audit data is read (list_audit_log() and RLS refuse
 * them too). The page streams behind o/[slug]/loading.tsx, so, like the other officer pages, the
 * 403 page is sent with HTTP 200.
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
    <Page>
      <PageHeader
        title="Audit log"
        description={`Every change to levels, members, invoices, payments and officer roles in ${org.name}, plus other officer actions, newest first. Times are Manila time. Entries can never be edited or deleted.`}
      />

      {page.entries.length === 0 ? (
        <EmptyState
          icon={History}
          title={cursor ? "No older entries" : "Nothing logged yet"}
          description={
            cursor ? "You have reached the first entry of the audit log." : "Officer actions will appear here as they happen."
          }
          action={
            cursor ? (
              <Button asChild variant="outline">
                <Link href={basePath}>Back to the newest entries</Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <PageSection id="audit-table" title={<span className="sr-only">Audit entries</span>}>
          {/* The table scrolls inside its own box on small screens; the page itself never scrolls sideways. */}
          <Table label="Audit entries (scrolls sideways)" className="min-w-[60rem]">
            <TableCaption>
              Audit log of {org.name}, newest first: when, who, action, record, and the values before and after.
            </TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Who</TableHead>
                <TableHead>Action</TableHead>
                <TableHead>Record</TableHead>
                <TableHead>Before</TableHead>
                <TableHead>After</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {page.entries.map((entry) => (
                <AuditRow key={entry.id} entry={entry} />
              ))}
            </TableBody>
          </Table>

          <Pagination
            label="Audit log pages"
            previousLabel="Newest entries"
            nextLabel="Older entries"
            previousHref={cursor ? basePath : null}
            nextHref={page.olderCursor ? `${basePath}?before=${encodeURIComponent(page.olderCursor)}` : null}
            status={`${page.entries.length.toLocaleString("en-PH")} ${page.entries.length === 1 ? "entry" : "entries"} on this page (up to ${AUDIT_PAGE_SIZE}).`}
          />
        </PageSection>
      )}
    </Page>
  );
}

function AuditRow({ entry }: { entry: AuditEntry }) {
  const changes = auditChanges(entry.before, entry.after);
  const actor = auditActorLabel(entry);
  return (
    <TableRow className="align-top">
      <TableCell className="whitespace-nowrap">
        <time dateTime={entry.created_at}>{formatAuditTime(entry.created_at)}</time>
      </TableCell>
      <TableCell className="max-w-48 break-words">
        <span className="font-medium">{actor}</span>
        {entry.actor_email && entry.actor_name && (
          <span className="block text-xs text-muted-foreground">{entry.actor_email}</span>
        )}
      </TableCell>
      <TableCell>
        <Badge variant={KIND_VARIANT[auditActionKind(entry.action)]}>{describeAuditAction(entry.action)}</Badge>
        <span className="mt-1 block font-mono text-xs text-muted-foreground">{entry.action}</span>
      </TableCell>
      <TableCell className="max-w-48 break-words">{entry.target_label ?? "—"}</TableCell>
      <TableCell className="max-w-72">
        {entry.before === null && entry.after !== null ? (
          <span className="text-muted-foreground">New record</span>
        ) : (
          <ChangeList changes={changes} side="before" />
        )}
      </TableCell>
      <TableCell className="max-w-72">
        {entry.after === null && entry.before !== null ? (
          <span className="text-muted-foreground">Deleted</span>
        ) : (
          <ChangeList changes={changes} side="after" />
        )}
      </TableCell>
    </TableRow>
  );
}

function ChangeList({ changes, side }: { changes: AuditChange[]; side: "before" | "after" }) {
  if (changes.length === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <dl className="space-y-1">
      {changes.map((change) => (
        <div key={change.field} className="break-words">
          {/* The colon is real text (not CSS content) so screen readers and copy-paste get "Dues: ₱500.00". */}
          <dt className="inline font-medium">{change.label}:</dt>{" "}
          <dd className="inline text-muted-foreground">{change[side]}</dd>
        </div>
      ))}
    </dl>
  );
}
