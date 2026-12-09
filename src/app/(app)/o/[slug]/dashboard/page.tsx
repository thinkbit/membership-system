import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { CalendarClock, Users, Wallet } from "lucide-react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  canViewDashboard,
  formatPeriodMonth,
  formatShortDate,
  manilaDateParts,
  RENEWAL_WINDOW_DAYS,
} from "@/lib/domain/dashboard";
import { MEMBER_STATUS_LABELS } from "@/lib/domain/member-status";
import { formatPhp } from "@/lib/domain/money";
import { getDashboardKpis } from "@/lib/dashboard";
import { getOrganizationBySlug } from "@/lib/orgs";

export const metadata: Metadata = { title: "Dashboard" };

const count = (n: number) => n.toLocaleString("en-PH");

export default async function OrgDashboardPage({ params }: PageProps<"/o/[slug]/dashboard">) {
  const { slug } = await params;
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  // Officers and read-only platform admins only; members get the 403 page.
  if (!canViewDashboard(org.access)) redirect("/forbidden");

  const now = new Date();
  const kpis = await getDashboardKpis(org.id, now);
  const { year } = manilaDateParts(now);

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
        <p className="text-sm text-muted-foreground">
          {org.name} as of {formatShortDate(kpis.renewalWindow.from)} (Manila time).
        </p>
      </div>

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
