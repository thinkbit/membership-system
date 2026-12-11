import type { Metadata } from "next";
import { Users } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Page, PageHeader } from "@/components/page";
import { TextLink } from "@/components/text-link";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Members" };

/**
 * Platform admin (read-only) entry point: one row per organization with its member count, linking
 * to that org's members table at /o/[slug]/members (where officers search, filter and sort).
 * admin/layout.tsx already requires the platform admin role.
 */
export default async function AdminMembersPage() {
  const supabase = await createClient();
  const { data: orgs } = await supabase.from("organizations").select("id, slug, name").order("name");

  const counts = await Promise.all(
    (orgs ?? []).map(async (org) => {
      const { count } = await supabase
        .from("members")
        .select("id", { count: "exact", head: true })
        .eq("org_id", org.id);
      return count ?? 0;
    }),
  );

  return (
    <Page>
      <PageHeader
        title="Members"
        description="All organizations, read-only. Open one to search, filter and sort its members."
      />

      {!orgs?.length ? (
        <EmptyState icon={Users} title="No organizations yet" />
      ) : (
        <Table label="Member counts per organization">
          <TableCaption>Member counts per organization</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>Organization</TableHead>
              <TableHead className="text-right">Members</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {orgs.map((org, i) => (
              <TableRow key={org.id}>
                <TableHead scope="row">
                  <TextLink href={`/o/${org.slug}/members`}>{org.name}</TextLink>
                </TableHead>
                <TableCell className="text-right tabular-nums">{counts[i].toLocaleString("en-PH")}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Page>
  );
}
