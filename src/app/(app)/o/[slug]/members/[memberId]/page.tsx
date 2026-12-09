import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { canViewMembers, formatManilaDate, formatMemberDate } from "@/lib/domain/member-list";
import { getOrgLevel } from "@/lib/levels";
import { getMember } from "@/lib/members";
import { getOrganizationBySlug } from "@/lib/orgs";

import { MemberStatusBadge } from "../member-status-badge";

export const metadata: Metadata = { title: "Member" };

export default async function MemberDetailPage({ params }: PageProps<"/o/[slug]/members/[memberId]">) {
  const { slug, memberId } = await params;
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  if (!canViewMembers(org.access)) redirect("/forbidden");

  // Scoped to this org: a malformed id, an unknown id and another org's member all 404.
  const member = await getMember(org.id, memberId);
  if (!member) notFound();
  const level = await getOrgLevel(org.id, member.level_id);

  const details: { label: string; value: React.ReactNode }[] = [
    { label: "Member number", value: member.member_no ?? "Not assigned yet" },
    { label: "Email", value: <span className="break-all">{member.email}</span> },
    { label: "Level", value: level?.name ?? "—" },
    { label: "Status", value: <MemberStatusBadge status={member.status} /> },
    { label: "Joined", value: formatMemberDate(member.joined_on) },
    { label: "Expires", value: member.expires_on ? formatMemberDate(member.expires_on) : "No expiry date" },
    { label: "Batch", value: member.batch ?? "—" },
    { label: "In the directory", value: member.directory_opt_in ? "Yes (opted in)" : "No" },
    { label: "Account", value: member.profile_id ? "Linked to a sign-in account" : "Not claimed yet" },
    { label: "Privacy consent", value: formatManilaDate(member.consent_at) },
    { label: "Record created", value: formatManilaDate(member.created_at) },
  ];

  return (
    <div className="mx-auto w-full max-w-3xl space-y-6">
      <Button asChild variant="ghost" size="sm" className="-ml-2">
        <Link href={`/o/${org.slug}/members`}>
          <ArrowLeft aria-hidden="true" />
          All members
        </Link>
      </Button>

      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight break-words">{member.full_name}</h1>
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          {member.member_no && <Badge variant="outline">{member.member_no}</Badge>}
          <MemberStatusBadge status={member.status} />
          <span>{org.name}</span>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Membership</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
            {details.map(({ label, value }) => (
              <div key={label} className="space-y-1">
                <dt className="text-xs font-medium text-muted-foreground uppercase">{label}</dt>
                <dd className="text-sm">{value}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
    </div>
  );
}
