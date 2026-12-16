import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Layers } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Page, PageHeader } from "@/components/page";
import { getJoinFormFields } from "@/lib/applications";
import { manilaToday } from "@/lib/domain/dashboard";
import { firstInvoiceNote, firstYearDues } from "@/lib/domain/first-year-dues";
import { formatLevelDues } from "@/lib/domain/membership-level";
import { getPublicJoinData } from "@/lib/levels";
import { JoinForm, type JoinLevel } from "./join-form";

export async function generateMetadata({ params }: PageProps<"/o/[slug]/join">): Promise<Metadata> {
  const data = await getPublicJoinData((await params).slug);
  return { title: data ? `Join ${data.org.name}` : "Join" };
}

/**
 * Public join page (no sign-in, MEM-04): pick an ACTIVE level, fill in the details and the org's
 * custom fields, accept the privacy notice and submit an application. An unknown slug shows the
 * not-found page. Only public data is read here (public_organizations, active levels, field
 * definitions). `?level=<id>` preselects a level, e.g. from /apply/<slug>.
 */
export default async function JoinPage({ params, searchParams }: PageProps<"/o/[slug]/join">) {
  const data = await getPublicJoinData((await params).slug);
  if (!data) notFound();
  const { org, levels } = data;
  const fields = levels.length > 0 ? await getJoinFormFields(org.id) : [];

  const requested = (await searchParams).level;
  const initialLevelId =
    typeof requested === "string" && levels.some((level) => level.id === requested)
      ? requested
      : levels.length === 1
        ? levels[0].id
        : "";

  // MEM-03-5: in calendar-year orgs a yearly level's first invoice is pro-rated to 31 December.
  const today = manilaToday(new Date());
  const joinLevels: JoinLevel[] = levels.map((level) => {
    const needsReview = level.approval === "review";
    const firstDues = firstYearDues({
      duesCentavos: level.dues_centavos,
      period: level.period,
      membershipYear: org.membership_year,
      joinDate: today,
    });
    return {
      id: level.id,
      name: level.name,
      description: level.description,
      duesLabel: formatLevelDues(level.dues_centavos, level.period),
      firstInvoiceNote: firstInvoiceNote(firstDues, { needsReview }),
      needsReview,
    };
  });

  return (
    <Page width="form">
      <PageHeader title={`Join ${org.name}`} description="Apply for membership. It takes about two minutes." />

      {joinLevels.length === 0 ? (
        <EmptyState
          icon={Layers}
          title="No open membership levels"
          description="This organization is not accepting applications right now."
        />
      ) : (
        <JoinForm slug={org.slug} orgName={org.name} levels={joinLevels} fields={fields} initialLevelId={initialLevelId} />
      )}
    </Page>
  );
}
