import type { Metadata } from "next";
import { forbidden, notFound } from "next/navigation";

import { Notice } from "@/components/notice";
import { Page, PageHeader } from "@/components/page";
import { formatPlainDate } from "@/lib/domain/plain-date";
import { canSendBoardReminders, canViewRenewalsBoard } from "@/lib/domain/renewals-board";
import { getOrganizationBySlug } from "@/lib/orgs";
import { getRenewalsBoard } from "@/lib/renewals-board";

import { RenewalsBoardLists } from "./board-lists";

export const metadata: Metadata = { title: "Renewals board" };

async function loadBoard(orgId: string) {
  try {
    return { ok: true as const, ...(await getRenewalsBoard(orgId, new Date())) };
  } catch {
    return { ok: false as const };
  }
}

/**
 * Renewals board (MEM-07-5): three lists with counts (due in the next 30 days, in grace, lapsed
 * this month), each member with number, name, level, expiry date and open amount in ₱. Owners
 * and admins can send a reminder to a whole list (after a confirmation); treasurers and platform
 * admins see the board read-only; members get 403. The lists sit side by side from `lg` and stack
 * on phones, each heading keeping its count.
 */
export default async function RenewalsBoardPage({ params }: PageProps<"/o/[slug]/renewals/board">) {
  const { slug } = await params;
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canViewRenewalsBoard(org.access)) forbidden();

  const canSend = canSendBoardReminders(org.access);
  const board = await loadBoard(org.id);

  return (
    <Page>
      <PageHeader
        breadcrumbs={[{ label: "Renewals", href: `/o/${org.slug}/renewals` }, { label: "Board" }]}
        title="Renewals board"
        description={
          board.ok
            ? `Who to remind as of ${formatPlainDate(board.today)} (Manila). Open amount is what the member still owes on open invoices.`
            : "Who to remind: members due to renew, in grace and lapsed this month."
        }
      />
      {!canSend && (
        <Notice tone="info">You can view this board. Only owners and admins can send reminders.</Notice>
      )}

      {!board.ok ? (
        <Notice tone="error">We could not load the renewals board. Reload the page to try again.</Notice>
      ) : (
        <RenewalsBoardLists lists={board.lists} today={board.today} slug={org.slug} canSend={canSend} />
      )}
    </Page>
  );
}
