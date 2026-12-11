import type { Metadata } from "next";
import Link from "next/link";
import { Wallet } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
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
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Dues &amp; payments</h1>
        <p className="text-sm text-muted-foreground">
          Payment proofs waiting for review and unpaid invoices in every organization, read-only. Treasurers, admins and
          owners confirm or reject payments and waive invoices in their organization.
        </p>
      </div>

      {failed ? (
        <p
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          We could not load the payments. Reload the page to try again.
        </p>
      ) : rows.length === 0 ? (
        <EmptyState icon={Wallet} title="No organizations yet" />
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm">
            <caption className="sr-only">Payments waiting for review and unpaid invoices per organization</caption>
            <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground uppercase">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">
                  Organization
                </th>
                <th scope="col" className="px-4 py-3 text-right font-medium">
                  Waiting for review
                </th>
                <th scope="col" className="px-4 py-3 text-right font-medium">
                  Unpaid invoices
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map(({ org, pending, open }) => (
                <tr key={org.id}>
                  <th scope="row" className="px-4 py-3 text-left font-medium">
                    <Link
                      href={`/o/${org.slug}/payments`}
                      className="rounded-sm text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    >
                      {org.name}
                    </Link>
                  </th>
                  <td className="px-4 py-3 text-right tabular-nums">{pending.toLocaleString("en-PH")}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{open.toLocaleString("en-PH")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
