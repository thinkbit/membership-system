import type { Metadata } from "next";
import { forbidden, notFound } from "next/navigation";

import { Page, PageHeader, PageSection } from "@/components/page";
import { linkClass } from "@/components/text-link";
import { canImportMembers } from "@/lib/domain/member-edit";
import { IMPORT_MAX_ROWS, IMPORT_STATUSES } from "@/lib/domain/member-import";
import { MEMBER_STATUS_LABELS } from "@/lib/domain/member-status";
import { getOrgLevels } from "@/lib/levels";
import { getOrganizationBySlug } from "@/lib/orgs";

import { ImportForm } from "./import-form";

export const metadata: Metadata = { title: "Import members" };

const COLUMNS: { name: string; required: boolean; help: string }[] = [
  { name: "full_name", required: true, help: "The member's full name." },
  { name: "email", required: true, help: "Must be unique: emails already in the organization are skipped as duplicates." },
  { name: "level", required: true, help: "The name of an active level." },
  { name: "batch", required: false, help: "For example the graduation year." },
  { name: "status", required: false, help: `${IMPORT_STATUSES.map((s) => MEMBER_STATUS_LABELS[s]).join(", ")}. Empty means Active.` },
  { name: "joined_on", required: false, help: "Date like 2026-01-31." },
  { name: "expires_on", required: false, help: "Date like 2026-12-31. Not before joined_on." },
];

export default async function ImportMembersPage({ params }: PageProps<"/o/[slug]/members/import">) {
  const { slug } = await params;
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canImportMembers(org.access)) forbidden();
  const levels = await getOrgLevels(org.id, { activeOnly: true });
  const membersPath = `/o/${org.slug}/members`;

  return (
    <Page width="content">
      <PageHeader
        breadcrumbs={[{ label: "Members", href: membersPath }, { label: "Import" }]}
        title="Import members"
        description={`Add up to ${IMPORT_MAX_ROWS.toLocaleString("en-PH")} members at once from a CSV file (1 MB at most). Rows with problems are skipped and listed row by row; the other rows are imported.`}
      />

      <PageSection id="file" title="Choose a file">
        <ImportForm slug={org.slug} membersHref={membersPath} hasLevels={levels.length > 0} />
      </PageSection>

      <PageSection
        id="columns"
        title="Columns"
        description="The first row must name the columns. Column order does not matter, and other columns are ignored. Each new member gets the next member number."
      >
        <ul className="space-y-2 text-sm">
          {COLUMNS.map((c) => (
            <li key={c.name}>
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{c.name}</code>{" "}
              <span className="text-muted-foreground">{c.required ? "(required)" : "(optional)"}</span> {c.help}
            </li>
          ))}
        </ul>
        <p className="text-sm">
          Levels in this organization: {levels.length ? levels.map((l) => l.name).join(", ") : "none yet"}.{" "}
          <a href={`${membersPath}/import/template`} download className={linkClass("inline")}>
            Download the template
          </a>
          .
        </p>
      </PageSection>
    </Page>
  );
}
