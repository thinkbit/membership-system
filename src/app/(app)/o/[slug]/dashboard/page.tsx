import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Layers, Users } from "lucide-react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { canViewMembers } from "@/lib/domain/member-list";
import { accessLabel, getOrganizationBySlug } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";

export async function generateMetadata({ params }: PageProps<"/o/[slug]/dashboard">): Promise<Metadata> {
  const org = await getOrganizationBySlug((await params).slug);
  return { title: org ? `Dashboard · ${org.name}` : "Dashboard" };
}

export default async function OrgDashboardPage({ params }: PageProps<"/o/[slug]/dashboard">) {
  const org = await getOrganizationBySlug((await params).slug);
  if (!org) notFound();

  // Every query filters by this org's id (and RLS enforces it), so the page only shows its data.
  const supabase = await createClient();
  const [members, levels] = await Promise.all([
    supabase.from("members").select("id", { count: "exact", head: true }).eq("org_id", org.id),
    supabase.from("membership_levels").select("id", { count: "exact", head: true }).eq("org_id", org.id),
  ]);

  const stats = [
    {
      label: "Members",
      value: members.count ?? 0,
      icon: Users,
      href: canViewMembers(org.access) ? `/o/${org.slug}/members` : null,
    },
    { label: "Membership levels", value: levels.count ?? 0, icon: Layers, href: `/o/${org.slug}/levels` },
  ];

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
        <p className="text-sm text-muted-foreground">
          {org.name} · /o/{org.slug} · {accessLabel(org.access)}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {stats.map(({ label, value, icon: Icon, href }) => (
          <Card key={label}>
            <CardHeader>
              <CardDescription className="flex items-center gap-2">
                <Icon aria-hidden="true" className="size-4" />
                {label}
              </CardDescription>
              <CardTitle className="text-3xl">{value}</CardTitle>
            </CardHeader>
            <CardContent className="text-sm text-muted-foreground">
              {href ? (
                <Link
                  href={href}
                  className="rounded-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  View {label.toLowerCase()}
                </Link>
              ) : (
                <>In {org.name} only.</>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
