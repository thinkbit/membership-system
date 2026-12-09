import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarClock, Layers, Users, Wallet } from "lucide-react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  canViewDashboard,
  formatPeriodMonth,
  formatShortDate,
  manilaDateParts,
  RENEWAL_WINDOW_DAYS,
} from "@/lib/domain/dashboard";
import { canViewMembers } from "@/lib/domain/member-list";
import { MEMBER_STATUS_LABELS } from "@/lib/domain/member-status";
import { formatPhp } from "@/lib/domain/money";
import { getDashboardKpis } from "@/lib/dashboard";
import { accessLabel, getOrganizationBySlug } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";

export async function generateMetadata({ params }: PageProps<"/o/[slug]/dashboard">): Promise<Metadata> {
  const org = await getOrganizationBySlug((await params).slug);
  return { title: org ? `Dashboard · ${org.name}` : "Dashboard" };
}

const count = (n: number) => n.toLocaleString("en-PH");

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

  // Officers and read-only platform admins also see the KPI sections (MEM-10).
  const showKpis = canViewDashboard(org.access);
  const now = new Date();
  const kpis = showKpis ? await getDashboardKpis(org.id, now) : null;
  const { year } = manilaDateParts(now);

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
        <p className="text-sm text-muted-foreground">
          {org.name} · /o/{org.slug} · {accessLabel(org.access)}
          {kpis && <> · as of {formatShortDate(kpis.renewalWindow.from)} (Manila time)</>}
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

      {kpis && (
        <>
          {kpis.error && (
            <p role="alert" className="rounded-md border border-destructive/50 px-3 py-2 text-sm text-destructive">
              {kpis.error}
            </p>
          )}

          <section aria-labelledby="kpi-heading" className="space-y-3">
            <h2 id="kpi-heading" className="sr-only">
              Key numbers
            </h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <KpiCard
                icon={CalendarClock}
                label={`Renewals due in ${RENEWAL_WINDOW_DAYS} days`}
                value={count(kpis.renewalsDue)}
                note={`Active members expiring ${formatShortDate(kpis.renewalWindow.from)} – ${formatShortDate(kpis.renewalWindow.to)}`}
              />
              <KpiCard
                icon={Wallet}
                label="Dues collected this month"
                value={kpis.duesThisMonth === null ? "—" : formatPhp(kpis.duesThisMonth)}
                note={`Confirmed payments, ${formatPeriodMonth(now)}`}
              />
              <KpiCard
                icon={Wallet}
                label="Dues collected this year"
                value={kpis.duesThisYear === null ? "—" : formatPhp(kpis.duesThisYear)}
                note={`Confirmed payments, ${year}`}
              />
            </div>
          </section>

          <section aria-labelledby="status-heading" className="space-y-3">
            <div className="flex items-baseline justify-between gap-2">
              <h2 id="status-heading" className="flex items-center gap-2 text-lg font-semibold">
                <Users aria-hidden="true" className="size-5" />
                Members by status
              </h2>
              <p className="text-sm text-muted-foreground">{count(kpis.totalMembers)} in total</p>
            </div>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {kpis.byStatus.map(({ status, count: n }) => (
                <div key={status} className="rounded-xl border bg-card p-4">
                  <dt className="text-sm text-muted-foreground">{MEMBER_STATUS_LABELS[status]}</dt>
                  <dd className="mt-1 text-2xl font-semibold tabular-nums">{count(n)}</dd>
                </div>
              ))}
            </dl>
          </section>
        </>
      )}
    </div>
  );
}

function KpiCard({
  icon: Icon,
  label,
  value,
  note,
}: {
  icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" }>;
  label: string;
  value: string;
  note: string;
}) {
  return (
    <Card>
      <CardHeader>
        <CardDescription className="flex items-center gap-2">
          <Icon aria-hidden="true" className="size-4" />
          {label}
        </CardDescription>
        <CardTitle className="text-3xl tabular-nums">{value}</CardTitle>
      </CardHeader>
      <CardContent className="text-sm text-muted-foreground">{note}</CardContent>
    </Card>
  );
}
