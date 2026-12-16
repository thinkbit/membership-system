import type { Metadata } from "next";
import { Mail } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Notice } from "@/components/notice";
import { Page, PageHeader } from "@/components/page";
import { TextLink } from "@/components/text-link";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Outbox" };

/**
 * Platform admin (read-only) entry point to the outbox (MEM-09-1): queued emails per organization,
 * linking to that org's outbox viewer at /o/[slug]/outbox. admin/layout.tsx requires the platform
 * admin role; RLS lets platform admins read outbox rows but never write them.
 */
export default async function AdminOutboxPage() {
  const supabase = await createClient();
  const { data: orgs, error } = await supabase.from("organizations").select("id, slug, name").order("name");
  const rows = await Promise.all(
    (orgs ?? []).map(async (org) => {
      const [all, queued] = await Promise.all([
        supabase.from("outbox").select("id", { count: "exact", head: true }).eq("org_id", org.id),
        supabase.from("outbox").select("id", { count: "exact", head: true }).eq("org_id", org.id).eq("status", "queued"),
      ]);
      return { org, total: all.count ?? 0, queued: queued.count ?? 0, failed: Boolean(all.error || queued.error) };
    }),
  );
  const failed = Boolean(error) || rows.some((row) => row.failed);

  return (
    <Page>
      <PageHeader
        title="Outbox"
        description="Emails the app produced in every organization, read-only. Open an organization to read its emails."
      />
      <Notice tone="info" role="none" title="These emails are simulated and never sent.">
        Nothing in the outbox is ever sent to a real inbox.
      </Notice>

      {failed ? (
        <Notice tone="error">We could not load the outbox. Reload the page to try again.</Notice>
      ) : rows.length === 0 ? (
        <EmptyState icon={Mail} title="No organizations yet" />
      ) : (
        <Table label="Outbox per organization">
          <TableCaption>Emails in the outbox per organization</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>Organization</TableHead>
              <TableHead className="text-right">Queued</TableHead>
              <TableHead className="text-right">All emails</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map(({ org, queued, total }) => (
              <TableRow key={org.id}>
                <TableHead scope="row">
                  <TextLink href={`/o/${org.slug}/outbox`}>{org.name}</TextLink>
                </TableHead>
                <TableCell className="text-right tabular-nums">{queued.toLocaleString("en-PH")}</TableCell>
                <TableCell className="text-right tabular-nums">{total.toLocaleString("en-PH")}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Page>
  );
}
