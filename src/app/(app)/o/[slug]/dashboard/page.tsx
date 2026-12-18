import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import {
  BarChart3,
  CalendarCheck,
  CalendarClock,
  Layers,
  ReceiptText,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";

import { describedBy, FieldError } from "@/components/form-field";
import { Notice } from "@/components/notice";
import { Page, PageHeader, PageSection } from "@/components/page";
import {
  DuesAgeingWidget,
  MemberFlowWidget,
  ReportSkeleton,
  RetentionWidget,
} from "@/components/reports/report-widgets";
import { TextLink } from "@/components/text-link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { IconChip, type IconChipTone } from "@/components/ui/icon-chip";
import {
  canViewDashboard,
  formatPeriodMonth,
  formatShortDate,
  manilaDateParts,
  manilaToday,
  RENEWAL_WINDOW_DAYS,
  type IsoDate,
} from "@/lib/domain/dashboard";
import { canViewMembers } from "@/lib/domain/member-list";
import { MEMBER_STATUS_LABELS } from "@/lib/domain/member-status";
import { formatPhp } from "@/lib/domain/money";
import { parseReportDate, REPORT_DATE_MIN } from "@/lib/domain/reports";
import { getDashboardKpis } from "@/lib/dashboard";
import { getDuesAgeing, getMemberFlow, getRetention } from "@/lib/reports";
import { accessLabel, getOrganizationBySlug } from "@/lib/orgs";
import { createClient } from "@/lib/supabase/server";

import { memberStatusStyle } from "../members/member-status-badge";

export async function generateMetadata({ params }: PageProps<"/o/[slug]/dashboard">): Promise<Metadata> {
  const org = await getOrganizationBySlug((await params).slug);
  return { title: org ? `Dashboard · ${org.name}` : "Dashboard" };
}

const count = (n: number) => n.toLocaleString("en-PH");

export default async function OrgDashboardPage({ params, searchParams }: PageProps<"/o/[slug]/dashboard">) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const org = await getOrganizationBySlug(slug);
  if (!org) notFound();
  // The org dashboard is for officers and platform admins. A member (who reaches this URL from the
  // org switcher or the public page's "Already a member? Sign in" link) goes to their own member
  // dashboard instead, before anything about the org is read.
  if (!canViewDashboard(org.access)) redirect("/");

  // Every query filters by this org's id (and RLS enforces it), so the page only shows its data.
  const supabase = await createClient();
  const [members, levels] = await Promise.all([
    supabase.from("members").select("id", { count: "exact", head: true }).eq("org_id", org.id),
    supabase.from("membership_levels").select("id", { count: "exact", head: true }).eq("org_id", org.id),
  ]);

  // Officers and read-only platform admins also see the KPI sections (MEM-10).
  const showKpis = canViewDashboard(org.access);

  const stats = [
    {
      label: "Members",
      value: members.count ?? 0,
      icon: Users,
      tone: "people" as IconChipTone,
      note: showKpis ? "Everyone on the member list, whatever their status." : null,
      href: canViewMembers(org.access) ? `/o/${org.slug}/members` : null,
    },
    {
      label: "Membership levels",
      value: levels.count ?? 0,
      icon: Layers,
      tone: "brand" as IconChipTone,
      note: showKpis ? "Every level, archived ones included." : null,
      href: `/o/${org.slug}/levels`,
    },
  ];

  const now = new Date();
  const kpis = showKpis ? await getDashboardKpis(org.id, now) : null;
  const { year } = manilaDateParts(now);
  // MEM-10-3: the reports can be viewed for an earlier day (?asOf=YYYY-MM-DD). The value is checked
  // here on the server; a bad one shows a message and the reports fall back to today.
  const today = manilaToday(now);
  const reportDate = parseReportDate(query.asOf, today);
  const reportDay: IsoDate = reportDate.asOf ?? today;

  return (
    <Page>
      <PageHeader
        title="Dashboard"
        description={
          <>
            {org.name} · /o/{org.slug} · {accessLabel(org.access)}
            {kpis && <> · as of {formatShortDate(kpis.renewalWindow.from)} (Manila time)</>}
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2">
        {stats.map(({ label, value, icon, tone, note, href }) => (
          <Card key={label}>
            <CardHeader>
              <CardDescription className="flex items-center gap-2.5 font-semibold">
                <IconChip icon={icon} tone={tone} />
                {label}
              </CardDescription>
              <CardTitle className="text-4xl font-bold tracking-tight tabular-nums">{count(value)}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1 text-sm text-muted-foreground">
              {note && <p>{note}</p>}
              {href ? <TextLink href={href}>View {label.toLowerCase()}</TextLink> : <p>In {org.name} only.</p>}
            </CardContent>
          </Card>
        ))}
      </div>

      {kpis && (
        <>
          {kpis.error && <Notice tone="error">{kpis.error}</Notice>}

          <section aria-labelledby="kpi-heading" className="space-y-3">
            <h2 id="kpi-heading" className="sr-only">
              Key numbers
            </h2>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <KpiCard
                icon={CalendarClock}
                tone="brand"
                label={`Renewals due in ${RENEWAL_WINDOW_DAYS} days`}
                value={count(kpis.renewalsDue)}
                note={`Active members whose membership ends ${formatShortDate(kpis.renewalWindow.from)} – ${formatShortDate(kpis.renewalWindow.to)} (today and the next ${RENEWAL_WINDOW_DAYS - 1} days).`}
              />
              <KpiCard
                icon={Wallet}
                tone="money"
                label="Dues collected this month"
                value={kpis.duesThisMonth === null ? "—" : formatPhp(kpis.duesThisMonth)}
                note={`Payments confirmed in ${formatPeriodMonth(now)} (Manila time). Proofs waiting for review are not counted.`}
              />
              <KpiCard
                icon={ReceiptText}
                tone="money"
                label="Dues collected this year"
                value={kpis.duesThisYear === null ? "—" : formatPhp(kpis.duesThisYear)}
                note={`Payments confirmed from 1 January ${year} to today (Manila time).`}
              />
            </div>
          </section>

          <PageSection
            id="status"
            title="Members by status"
            icon={Users}
            iconTone="people"
            description={`${count(kpis.totalMembers)} in total. Each member is counted once, under their current status.`}
          >
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {kpis.byStatus.map(({ status, count: n }) => {
                const { tone, Icon } = memberStatusStyle(status);
                return (
                  <div key={status} className="rounded-xl border bg-card p-4">
                    <dt className="flex items-center gap-2 text-sm text-muted-foreground">
                      <IconChip icon={Icon} tone={tone} size="sm" />
                      {MEMBER_STATUS_LABELS[status]}
                    </dt>
                    <dd className="mt-2 text-3xl font-bold tracking-tight tabular-nums">{count(n)}</dd>
                  </div>
                );
              })}
            </dl>
          </PageSection>

          <form
            method="get"
            aria-label="Choose the report date"
            className="grid gap-4 rounded-xl border bg-card p-4 sm:grid-cols-[minmax(0,16rem)_auto_1fr] sm:items-end sm:p-6"
            noValidate
          >
            <div className="space-y-2">
              <Label htmlFor="asOf">Report date</Label>
              <Input
                id="asOf"
                name="asOf"
                type="date"
                min={REPORT_DATE_MIN}
                max={today}
                defaultValue={reportDate.value || today}
                className="h-11 sm:h-9"
                aria-invalid={reportDate.error ? true : undefined}
                aria-describedby={describedBy("asOf", !!reportDate.error, "asOf-hint")}
              />
            </div>
            <Button type="submit" variant="outline" className="h-11 sm:h-9">
              Show reports
            </Button>
            <p id="asOf-hint" className="text-sm text-muted-foreground sm:self-center">
              The chart, retention rate and dues ageing below are for{" "}
              <span className="font-medium text-foreground">{formatShortDate(reportDay)}</span>
              {reportDate.asOf ? (
                <>
                  {" "}
                  · <TextLink href={`/o/${org.slug}/dashboard`}>Show today</TextLink>
                </>
              ) : (
                " (today)"
              )}
              .
            </p>
            {reportDate.error && <FieldError id="asOf" message={reportDate.error} className="sm:col-span-3" />}
          </form>

          {/* MEM-10-2 reports: each loads (and can fail or be empty) on its own. */}
          <PageSection
            id="member-flow"
            title="New and lapsed members"
            icon={BarChart3}
            iconTone="brand"
            description="Per month for the last 12 months (Manila time). New = joined that month; lapsed = grace period ended without payment."
          >
            <Suspense fallback={<ReportSkeleton variant="chart" label="Loading new and lapsed members…" />}>
              <MemberFlowReport orgId={org.id} asOf={reportDate.asOf} />
            </Suspense>
          </PageSection>

          <div className="grid gap-6 lg:grid-cols-2">
            <PageSection id="retention" title="Retention rate" icon={CalendarCheck} iconTone="people">
              <Suspense fallback={<ReportSkeleton variant="stat" label="Loading retention rate…" />}>
                <RetentionReport orgId={org.id} asOf={reportDate.asOf} />
              </Suspense>
            </PageSection>

            <PageSection
              id="dues-ageing"
              title="Dues ageing"
              icon={ReceiptText}
              iconTone="danger"
              description="Unpaid invoices past their due date, by days overdue."
            >
              <Suspense fallback={<ReportSkeleton variant="buckets" label="Loading dues ageing…" />}>
                <DuesAgeingReport orgId={org.id} asOf={reportDate.asOf} />
              </Suspense>
            </PageSection>
          </div>
        </>
      )}
    </Page>
  );
}

type ReportProps = { orgId: string; asOf: IsoDate | null };

async function MemberFlowReport({ orgId, asOf }: ReportProps) {
  return <MemberFlowWidget result={await getMemberFlow(orgId, { asOf })} />;
}

async function RetentionReport({ orgId, asOf }: ReportProps) {
  return <RetentionWidget result={await getRetention(orgId, asOf)} />;
}

async function DuesAgeingReport({ orgId, asOf }: ReportProps) {
  return <DuesAgeingWidget result={await getDuesAgeing(orgId, asOf)} />;
}

function KpiCard({
  icon,
  tone,
  label,
  value,
  note,
}: {
  icon: LucideIcon;
  tone: IconChipTone;
  label: string;
  value: string;
  note: string;
}) {
  return (
    <Card>
      <CardHeader>
        <CardDescription className="flex items-center gap-2.5 font-semibold">
          <IconChip icon={icon} tone={tone} />
          {label}
        </CardDescription>
        <CardTitle className="text-4xl font-bold tracking-tight tabular-nums">{value}</CardTitle>
      </CardHeader>
      <CardContent className="text-sm text-muted-foreground">{note}</CardContent>
    </Card>
  );
}
