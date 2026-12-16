import type { Metadata } from "next";
import { FileCheck } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Notice } from "@/components/notice";
import { Page, PageHeader } from "@/components/page";
import { TextLink } from "@/components/text-link";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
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
    <Page>
      <PageHeader
        title="Applications"
        description="Applications waiting for review in every organization, read-only. Owners and admins approve or reject them in their organization."
      />

      {failed ? (
        <Notice tone="error">We could not load the applications. Reload the page to try again.</Notice>
      ) : counts.length === 0 ? (
        <EmptyState icon={FileCheck} title="No organizations yet" />
      ) : (
        <Table label="Applications per organization">
          <TableCaption>Applications waiting for review per organization</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>Organization</TableHead>
              <TableHead className="text-right">Waiting for review</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {counts.map(({ org, count }) => (
              <TableRow key={org.id}>
                <TableHead scope="row">
                  <TextLink href={`/o/${org.slug}/applications`}>{org.name}</TextLink>
                </TableHead>
                <TableCell className="text-right tabular-nums">{count.toLocaleString("en-PH")}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Page>
  );
}
