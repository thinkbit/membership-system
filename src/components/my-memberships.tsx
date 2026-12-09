import Link from "next/link";
import { AlertCircle, IdCard } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { isInGoodStanding, MEMBER_STATUS_LABELS } from "@/lib/domain/member-status";
import { getMyMemberships, MembershipsLoadError, type MyMembership } from "@/lib/memberships";

const dateFormat = new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeZone: "Asia/Manila" });

function formatDate(isoDate: string): string {
  // Date-only values: noon UTC keeps the same calendar day in Asia/Manila.
  return dateFormat.format(new Date(`${isoDate}T12:00:00Z`));
}

async function load(): Promise<{ ok: true; items: MyMembership[] } | { ok: false }> {
  try {
    return { ok: true, items: await getMyMemberships() };
  } catch (error) {
    if (error instanceof MembershipsLoadError) return { ok: false };
    throw error;
  }
}

/**
 * "Your memberships" on the dashboard: the member rows linked to this account, including rows
 * an officer imported with the user's email and that were claimed at sign-in.
 */
export async function MyMemberships() {
  const result = await load();

  return (
    <section aria-labelledby="my-memberships-heading" className="space-y-4">
      <h2 id="my-memberships-heading" className="text-lg font-semibold">
        Your memberships
      </h2>
      {!result.ok ? (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm"
        >
          <AlertCircle aria-hidden="true" className="size-5 shrink-0 text-destructive" />
          <div className="space-y-1">
            <p className="font-medium text-destructive">We could not load your memberships.</p>
            <p className="text-muted-foreground">Check your connection, then reload the page.</p>
          </div>
        </div>
      ) : result.items.length === 0 ? (
        <EmptyState
          icon={IdCard}
          headingLevel="h3"
          title="No membership linked to this account"
          description="If your club added you as a member, sign in with the email address they have on file. Your membership is linked automatically once that email is confirmed."
        />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2">
          {result.items.map((m) => (
            <li key={m.memberId}>
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">
                    <Link
                      href={`/o/${m.orgSlug}`}
                      className="rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    >
                      {m.orgName}
                    </Link>
                  </CardTitle>
                  <CardDescription>{m.levelName ?? "Membership"}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-2 text-sm">
                  <Badge variant={isInGoodStanding(m.status) ? "default" : "secondary"}>
                    {MEMBER_STATUS_LABELS[m.status]}
                  </Badge>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-muted-foreground">
                    <dt>Member no.</dt>
                    <dd className="text-foreground">{m.memberNo ?? "Not assigned yet"}</dd>
                    <dt>Valid until</dt>
                    <dd className="text-foreground">{m.expiresOn ? formatDate(m.expiresOn) : "No end date"}</dd>
                  </dl>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function MyMembershipsSkeleton() {
  return (
    <div role="status" aria-live="polite" className="space-y-4">
      <span className="sr-only">Loading your memberships…</span>
      <Skeleton className="h-6 w-48" />
      <div className="grid gap-4 sm:grid-cols-2">
        <Skeleton className="h-36 w-full rounded-xl" />
        <Skeleton className="h-36 w-full rounded-xl" />
      </div>
    </div>
  );
}
