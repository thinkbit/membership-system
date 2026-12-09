import type { Metadata } from "next";
import Link from "next/link";
import { Layers } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { LEVEL_APPROVAL_LABELS, LEVEL_PERIOD_LABELS } from "@/lib/domain/membership-level";
import { formatPhp } from "@/lib/domain/money";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Membership levels" };

/**
 * Platform admin (read-only) view of every org's levels, for support. Org owners and admins
 * create and edit levels at /o/[slug]/levels. admin/layout.tsx already requires the admin role.
 */
export default async function AdminLevelsPage() {
  const supabase = await createClient();
  const [{ data: levels, error: levelsError }, { data: orgs, error: orgsError }] = await Promise.all([
    supabase
      .from("membership_levels")
      .select("id, org_id, name, dues_centavos, period, approval, active")
      .order("org_id")
      .order("sort_order")
      .order("name"),
    supabase.from("organizations").select("id, slug, name"),
  ]);
  const orgById = new Map((orgs ?? []).map((o) => [o.id, o]));
  const rows = (levels ?? []).sort((a, b) =>
    (orgById.get(a.org_id)?.name ?? "").localeCompare(orgById.get(b.org_id)?.name ?? ""),
  );

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Membership levels</h1>
        <p className="text-sm text-muted-foreground">
          All organizations, read-only. Owners and admins manage levels in their organization.
        </p>
      </div>

      {levelsError || orgsError ? (
        <p
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          We could not load the membership levels. Reload the page to try again.
        </p>
      ) : rows.length === 0 ? (
        <EmptyState icon={Layers} title="No membership levels yet" />
      ) : (
        <div className="overflow-x-auto rounded-xl border bg-card">
          <table className="w-full text-sm">
            <caption className="sr-only">Membership levels across organizations</caption>
            <thead className="border-b bg-muted/50 text-left text-xs text-muted-foreground uppercase">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">Organization</th>
                <th scope="col" className="px-4 py-3 font-medium">Level</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Dues</th>
                <th scope="col" className="hidden px-4 py-3 font-medium md:table-cell">Period</th>
                <th scope="col" className="hidden px-4 py-3 font-medium md:table-cell">Approval</th>
                <th scope="col" className="px-4 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((level) => {
                const org = orgById.get(level.org_id);
                return (
                  <tr key={level.id}>
                    <td className="px-4 py-3">
                      {org ? (
                        <Link href={`/o/${org.slug}/levels`} className="text-primary underline-offset-4 hover:underline">
                          {org.name}
                        </Link>
                      ) : (
                        "—"
                      )}
                    </td>
                    <th scope="row" className="px-4 py-3 text-left font-medium">{level.name}</th>
                    <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                      {formatPhp(level.dues_centavos)}
                    </td>
                    <td className="hidden px-4 py-3 md:table-cell">{LEVEL_PERIOD_LABELS[level.period]}</td>
                    <td className="hidden px-4 py-3 md:table-cell">{LEVEL_APPROVAL_LABELS[level.approval]}</td>
                    <td className="px-4 py-3">
                      <Badge variant={level.active ? "secondary" : "outline"}>
                        {level.active ? "Active" : "Archived"}
                      </Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
