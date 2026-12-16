import { notFound } from "next/navigation";

import { getOrganizationBySlug } from "@/lib/orgs";
import { OrgHeader } from "./_components/org-header";

// Second line of defense (RLS is the first): anyone who is not part of the org sees a 404,
// the same page as for an org that does not exist.
export default async function OrgLayout({ children, params }: LayoutProps<"/o/[slug]">) {
  const { slug } = await params;
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  return (
    <>
      <OrgHeader org={org} />
      {children}
    </>
  );
}
