import { canExportMembers } from "@/lib/domain/member-edit";
import { exportFileName, membersToCsv } from "@/lib/domain/member-export";
import { memberListSearchParams, parseMemberListParams } from "@/lib/domain/member-list";
import { getOrgLevels } from "@/lib/levels";
import { listMembersForExport } from "@/lib/members";
import { getOrganizationBySlug } from "@/lib/orgs";

/**
 * CSV export of the members table (MEM-05-2): exactly the members matching the table's search,
 * status and level filters (same URL params, validated by parseMemberListParams), in the table's
 * sort order, all pages. Officers of the org only; platform admins (read-only support) and members
 * get 403. Every cell is escaped against formula injection by membersToCsv().
 */
export async function GET(request: Request, { params }: RouteContext<"/o/[slug]/members/export">) {
  const { slug } = await params;
  // Redirects to /login (or to 2-step verification) when needed; null when the org is not visible.
  const org = await getOrganizationBySlug(slug);
  if (!org) return new Response("Not found", { status: 404 });
  if (!canExportMembers(org.access)) return new Response("Forbidden", { status: 403 });

  const url = new URL(request.url);
  const query = parseMemberListParams(Object.fromEntries([...url.searchParams.keys()].map((k) => [k, url.searchParams.getAll(k)])));

  try {
    const [levels, members] = await Promise.all([getOrgLevels(org.id), listMembersForExport(org.id, query)]);
    const csv = membersToCsv(members, new Map(levels.map((l) => [l.id, l.name])));
    return new Response(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${exportFileName(org.slug)}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("members export failed", error instanceof Error ? error.message : "unknown");
    // Back to the same table view, which shows "We could not export the members".
    const back = memberListSearchParams({ ...query, page: 1 });
    back.set("export", "failed");
    return Response.redirect(new URL(`/o/${org.slug}/members?${back.toString()}`, url), 303);
  }
}
