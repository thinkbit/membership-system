import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LayoutDashboard, Layers, Users } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { canViewDashboard } from "@/lib/domain/dashboard";
import { canViewMembers } from "@/lib/domain/member-list";
import { accessLabel, getOrganizationBySlug } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";

export async function generateMetadata({ params }: PageProps<"/o/[slug]">): Promise<Metadata> {
  const org = await getOrganizationBySlug((await params).slug);
  return { title: org?.name ?? "Organization" };
}

export default async function OrgHomePage({ params }: PageProps<"/o/[slug]">) {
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
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">{org.name}</h1>
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span>/o/{org.slug}</span>
          <Badge variant="secondary">{accessLabel(org.access)}</Badge>
        </div>
        {canViewDashboard(org.access) && (
          <Button asChild variant="outline" size="sm">
            <Link href={`/o/${org.slug}/dashboard`}>
              <LayoutDashboard aria-hidden="true" />
              Dashboard
            </Link>
          </Button>
        )}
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
