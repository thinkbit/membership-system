import type { Metadata } from "next";
import { Layers } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Notice } from "@/components/notice";
import { Page, PageHeader } from "@/components/page";
import { TextLink } from "@/components/text-link";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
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
    <Page>
      <PageHeader
        title="Membership levels"
        description="All organizations, read-only. Owners and admins manage levels in their organization."
      />

      {levelsError || orgsError ? (
        <Notice tone="error">We could not load the membership levels. Reload the page to try again.</Notice>
      ) : rows.length === 0 ? (
        <EmptyState icon={Layers} title="No membership levels yet" />
      ) : (
        <Table label="Membership levels across organizations">
          <TableCaption>Membership levels across organizations</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>Organization</TableHead>
              <TableHead>Level</TableHead>
              <TableHead className="text-right">Dues</TableHead>
              <TableHead className="hidden md:table-cell">Period</TableHead>
              <TableHead className="hidden md:table-cell">Approval</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((level) => {
              const org = orgById.get(level.org_id);
              return (
                <TableRow key={level.id}>
                  <TableCell>{org ? <TextLink href={`/o/${org.slug}/levels`}>{org.name}</TextLink> : "—"}</TableCell>
                  <TableHead scope="row">{level.name}</TableHead>
                  <TableCell className="text-right whitespace-nowrap tabular-nums">
                    {formatPhp(level.dues_centavos)}
                  </TableCell>
                  <TableCell className="hidden md:table-cell">{LEVEL_PERIOD_LABELS[level.period]}</TableCell>
                  <TableCell className="hidden md:table-cell">{LEVEL_APPROVAL_LABELS[level.approval]}</TableCell>
                  <TableCell>
                    <Badge variant={level.active ? "secondary" : "outline"}>{level.active ? "Active" : "Archived"}</Badge>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </Page>
  );
}
