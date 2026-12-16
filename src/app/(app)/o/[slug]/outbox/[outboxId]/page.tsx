import type { Metadata } from "next";
import { forbidden, notFound } from "next/navigation";
import { z } from "zod";

import { EmailPreview } from "@/components/communications/email-preview";
import { Notice } from "@/components/notice";
import { Page, PageHeader } from "@/components/page";
import { getOutboxRow } from "@/lib/communications";
import { canViewOutbox } from "@/lib/domain/email-template";
import { formatManilaDateTime, OUTBOX_STATUS_LABELS, outboxEmail } from "@/lib/domain/outbox";
import { getOrganizationBySlug } from "@/lib/orgs";

import { OutboxStatusBadge } from "../outbox-status-badge";

export const metadata: Metadata = { title: "Email preview" };

/** One outbox email rendered as the recipient would read it (plain text). Same access as the outbox. */
export default async function OutboxEmailPage({ params }: PageProps<"/o/[slug]/outbox/[outboxId]">) {
  const { slug, outboxId } = await params;
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canViewOutbox(org.access)) forbidden();
  if (!z.uuid().safeParse(outboxId).success) notFound();

  const row = await getOutboxRow(org.id, outboxId);
  if (!row) notFound();
  const email = outboxEmail(row);

  return (
    <Page width="content">
      <PageHeader
        breadcrumbs={[{ label: "Outbox", href: `/o/${org.slug}/outbox` }, { label: "Email preview" }]}
        title="Email preview"
        description="This is how the email reads. It is simulated and was never sent to a real inbox."
        badges={<OutboxStatusBadge status={row.status} />}
      />
      {row.status === "queued" && (
        <Notice tone="info" role="none">
          Status: {OUTBOX_STATUS_LABELS.queued}. The app wrote this email to the outbox instead of sending it.
        </Notice>
      )}
      <EmailPreview
        subject={email.subject}
        text={email.text}
        meta={[
          { label: "To", value: <span className="break-all">{row.toEmail}</span> },
          { label: "Template", value: email.templateLabel },
          { label: "Queued at", value: formatManilaDateTime(row.createdAt) },
          ...(row.sentAt ? [{ label: "Marked sent at", value: formatManilaDateTime(row.sentAt) }] : []),
        ]}
      />
    </Page>
  );
}
