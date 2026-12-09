import type { Metadata } from "next";
import Link from "next/link";
import { FileCheck } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Applications" };

/**
 * Platform admin (read-only) view: how many applications wait for review in each org, for support.
 * Owners and admins review them at /o/[slug]/applications. admin/layout.tsx requires the admin role.
 */
export default async function AdminApplicationsPage() {
  const supabase = await createClient();
  const { data: orgs, error } = await supabase.from("organizations").select("id, slug, name").order("name");
  const counts = await Promise.all(
    (orgs ?? []).map(async (org) => {
      const { count, error: countError } = await supabase
        .from("applications")
        .select("id", { count: "exact", head: true })
        .eq("org_id", org.id)
        .eq("status", "submitted");
      return { org, count: count ?? 0, failed: Boolean(countError) };
    }),
  );
  const failed = Boolean(error) || counts.some((row) => row.failed);

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Applications</h1>
        <p className="text-sm text-muted-foreground">
          Applications waiting for review in every organization, read-only. Owners and admins approve or reject them in
          their organization.
        </p>
      </div>

      {failed ? (
        <p
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          We could not load the applications. Reload the page to try again.
        </p>
      ) : counts.length === 0 ? (
        <EmptyState icon={FileCheck} title="No organizations yet" />
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm">
            <caption className="sr-only">Applications waiting for review per organization</caption>
            <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground uppercase">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">Organization</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Waiting for review</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {counts.map(({ org, count }) => (
                <tr key={org.id}>
                  <th scope="row" className="px-4 py-3 text-left font-medium">
                    <Link
                      href={`/o/${org.slug}/applications`}
                      className="rounded-sm text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    >
                      {org.name}
                    </Link>
                  </th>
                  <td className="px-4 py-3 text-right tabular-nums">{count.toLocaleString("en-PH")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
