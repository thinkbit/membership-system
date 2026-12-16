import type { Metadata } from "next";
import { forbidden, notFound } from "next/navigation";
import { Mail } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { FilterBar, Pagination } from "@/components/list";
import { Notice } from "@/components/notice";
import { Page, PageHeader } from "@/components/page";
import { TextLink } from "@/components/text-link";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getOutboxPage, type OutboxRow } from "@/lib/communications";
import { canViewOutbox } from "@/lib/domain/email-template";
import {
  formatManilaDateTime,
  OUTBOX_PAGE_SIZE,
  OUTBOX_STATUS_LABELS,
  OUTBOX_STATUSES,
  outboxEmail,
  parseOutboxStatus,
  parsePageNumber,
} from "@/lib/domain/outbox";
import { getOrganizationBySlug } from "@/lib/orgs";

import { OutboxStatusBadge } from "./outbox-status-badge";

export const metadata: Metadata = { title: "Outbox" };

/**
 * The org's outbox (MEM-09-1): every email the app produced, newest first, with recipient,
 * template, status and time; each opens a rendered preview. Owners, admins and platform admins
 * (read-only) only: treasurers and members get 403. Nothing here is ever sent for real.
 */
export default async function OutboxPage({ params, searchParams }: PageProps<"/o/[slug]/outbox">) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canViewOutbox(org.access)) forbidden();

  const status = parseOutboxStatus(query.status);
  const recipient = typeof query.recipient === "string" ? query.recipient.trim().slice(0, 200) : "";
  const page = parsePageNumber(query.page);
  // A failed read throws; outbox/error.tsx shows it with a "Try again" button.
  const { rows, total } = await getOutboxPage(org.id, { status, recipient, page });

  const base = `/o/${org.slug}/outbox`;
  const filtered = Boolean(status || recipient);
  const pages = Math.max(1, Math.ceil(total / OUTBOX_PAGE_SIZE));
  const pageHref = (n: number) => {
    const params = new URLSearchParams();
    if (status) params.set("status", status);
    if (recipient) params.set("recipient", recipient);
    if (n > 1) params.set("page", String(n));
    const qs = params.toString();
    return qs ? `${base}?${qs}` : base;
  };

  return (
    <Page>
      <PageHeader
        title="Outbox"
        description="Every email the app has produced for this organization: template emails, announcements, renewal reminders, payment and application notices. Open one to read it as the member would."
      />
      <Notice tone="info" role="none" title="These emails are simulated and never sent.">
        Nothing in the outbox is ever sent to a real inbox. &ldquo;Queued&rdquo; means the app wrote the email here instead
        of sending it.
      </Notice>

      <FilterBar
        action={base}
        label="Search and filter the outbox"
        clearHref={filtered ? base : null}
        columnsClassName="lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]"
      >
        <div className="space-y-2">
          <Label htmlFor="recipient">Recipient</Label>
          <Input
            id="recipient"
            name="recipient"
            type="search"
            defaultValue={recipient}
            placeholder="Email address"
            autoComplete="off"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="status">Status</Label>
          <NativeSelect id="status" name="status" defaultValue={status ?? ""}>
            <option value="">All statuses</option>
            {OUTBOX_STATUSES.map((s) => (
              <option key={s} value={s}>
                {OUTBOX_STATUS_LABELS[s]}
              </option>
            ))}
          </NativeSelect>
        </div>
      </FilterBar>

      {rows.length === 0 ? (
        <EmptyState
          icon={Mail}
          title={filtered ? "No emails match your search" : "No emails yet"}
          description={
            filtered
              ? "Try another address or status, or clear the search."
              : "Emails appear here when you queue a template or an announcement, and when the app writes a reminder or notice."
          }
        />
      ) : (
        <>
          <OutboxList rows={rows} base={base} />
          <Pagination
            label="Outbox pages"
            previousHref={page > 1 ? pageHref(page - 1) : null}
            nextHref={page < pages ? pageHref(page + 1) : null}
            status={`Page ${page.toLocaleString("en-PH")} of ${pages.toLocaleString("en-PH")} · ${total.toLocaleString("en-PH")} ${total === 1 ? "email" : "emails"}`}
          />
        </>
      )}
    </Page>
  );
}

/** Cards on phones (no sideways scrolling at 375 px), a table from md up. */
function OutboxList({ rows, base }: { rows: OutboxRow[]; base: string }) {
  return (
    <>
      <ul className="divide-y rounded-xl border bg-card md:hidden" aria-label="Emails">
        {rows.map((row) => {
          const email = outboxEmail(row);
          return (
            <li key={row.id} className="space-y-1 px-4 py-3 text-sm">
              <TextLink href={`${base}/${row.id}`} className="block break-words">
                {email.subject}
              </TextLink>
              <p className="break-all text-muted-foreground">To {row.toEmail}</p>
              <p className="break-words text-muted-foreground">{email.templateLabel}</p>
              <div className="flex flex-wrap items-center gap-2">
                <OutboxStatusBadge status={row.status} />
                <span className="text-muted-foreground">{formatManilaDateTime(row.createdAt)}</span>
              </div>
            </li>
          );
        })}
      </ul>

      <Table label="Emails in the outbox" containerClassName="hidden md:block">
        <TableCaption>Emails in the outbox, newest first</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>Recipient</TableHead>
            <TableHead>Subject</TableHead>
            <TableHead>Template</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Queued at</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const email = outboxEmail(row);
            return (
              <TableRow key={row.id} className="align-top">
                <TableHead scope="row" className="font-normal break-all whitespace-normal">
                  {row.toEmail}
                </TableHead>
                <TableCell className="whitespace-normal break-words">
                  <TextLink href={`${base}/${row.id}`}>{email.subject}</TextLink>
                </TableCell>
                <TableCell className="whitespace-normal break-words">{email.templateLabel}</TableCell>
                <TableCell>
                  <OutboxStatusBadge status={row.status} />
                </TableCell>
                <TableCell className="whitespace-nowrap">{formatManilaDateTime(row.createdAt)}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </>
  );
}
