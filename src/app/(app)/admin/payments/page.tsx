import type { Metadata } from "next";
import { Wallet } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Notice } from "@/components/notice";
import { Page, PageHeader } from "@/components/page";
import { TextLink } from "@/components/text-link";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Dues & payments" };

/**
 * Platform admin (read-only) view (MEM-06-2): payment proofs waiting for review and open invoices
 * in every organization, for support. Treasurers, admins and owners confirm, reject and waive at
 * /o/[slug]/payments and /o/[slug]/invoices. admin/layout.tsx requires the admin role.
 */
export default async function AdminPaymentsPage() {
  const supabase = await createClient();
  const { data: orgs, error } = await supabase.from("organizations").select("id, slug, name").order("name");
  const rows = await Promise.all(
    (orgs ?? []).map(async (org) => {
      const [pending, open] = await Promise.all([
        supabase
          .from("payments")
          .select("id", { count: "exact", head: true })
          .eq("org_id", org.id)
          .eq("status", "pending"),
        supabase
          .from("invoices")
          .select("id", { count: "exact", head: true })
          .eq("org_id", org.id)
          .eq("status", "open"),
      ]);
      return {
        org,
        pending: pending.count ?? 0,
        open: open.count ?? 0,
        failed: Boolean(pending.error || open.error),
      };
    }),
  );
  const failed = Boolean(error) || rows.some((row) => row.failed);

  return (
    <Page>
      <PageHeader
        title="Dues & payments"
        description="Payment proofs waiting for review and unpaid invoices in every organization, read-only. Treasurers, admins and owners confirm or reject payments and waive invoices in their organization."
      />

      {failed ? (
        <Notice tone="error">We could not load the payments. Reload the page to try again.</Notice>
      ) : rows.length === 0 ? (
        <EmptyState icon={Wallet} title="No organizations yet" />
      ) : (
        <Table label="Payments per organization">
          <TableCaption>Payments waiting for review and unpaid invoices per organization</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>Organization</TableHead>
              <TableHead className="text-right">Waiting for review</TableHead>
              <TableHead className="text-right">Unpaid invoices</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(({ org, pending, open }) => (
              <TableRow key={org.id}>
                <TableHead scope="row">
                  <TextLink href={`/o/${org.slug}/payments`}>{org.name}</TextLink>
                </TableHead>
                <TableCell className="text-right tabular-nums">{pending.toLocaleString("en-PH")}</TableCell>
                <TableCell className="text-right tabular-nums">{open.toLocaleString("en-PH")}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Page>
  );
}
