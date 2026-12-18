import Link from "next/link";
import { IdCard, Pencil } from "lucide-react";

import { avatarKey, IllustratedAvatar } from "@/components/brand/illustrated-avatar";
import { EmptyState } from "@/components/empty-state";
import { Notice } from "@/components/notice";
import { Page, PageHeader, PageSection } from "@/components/page";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type { CurrentUser } from "@/lib/auth/session";
import { initials } from "@/lib/domain/member-portal";
import {
  getMyPortalMemberships,
  getMyProfile,
  getProfilePhotoUrl,
  PortalLoadError,
  type MyProfile,
  type PortalMembership,
} from "@/lib/member-portal";

import { MembershipSummary } from "./membership-summary";

type Loaded = { ok: true; profile: MyProfile; photoUrl: string | null; memberships: PortalMembership[] } | { ok: false };

async function load(): Promise<Loaded> {
  try {
    const [profile, memberships] = await Promise.all([getMyProfile(), getMyPortalMemberships()]);
    return { ok: true, profile, photoUrl: await getProfilePhotoUrl(profile.photoPath), memberships };
  } catch (error) {
    if (error instanceof PortalLoadError) return { ok: false };
    throw error;
  }
}

/**
 * Member dashboard (MEM-08): profile photo and name, then one summary per membership linked to
 * this account (status, level, expiry, open dues in ₱ and quick actions).
 */
export async function MemberDashboard({ user }: { user: CurrentUser }) {
  const result = await load();

  if (!result.ok) {
    return (
      <Page>
        <PageHeader title="Dashboard" />
        <Notice tone="error" title="We could not load your dashboard.">
          Check your connection, then reload the page.
        </Notice>
      </Page>
    );
  }

  const { profile, photoUrl, memberships } = result;
  const name = profile.displayName ?? user.name;

  return (
    <Page>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
        <Avatar className="size-16 border">
          {photoUrl && <AvatarImage src={photoUrl} alt="Your profile photo" className="object-cover" />}
          <AvatarFallback className="bg-transparent">
            <IllustratedAvatar seed={avatarKey({ id: user.id, email: user.email, name })} className="size-full" />
            <span className="sr-only">{initials(name)}</span>
          </AvatarFallback>
        </Avatar>
        <PageHeader
          className="min-w-0 flex-1"
          title={`Hi, ${name}`}
          description={
            <span className="break-all">{profile.phone ? `${profile.email} · ${profile.phone}` : profile.email}</span>
          }
          actions={
            <Button asChild variant="outline">
              <Link href="/profile">
                <Pencil aria-hidden="true" />
                Edit profile
              </Link>
            </Button>
          }
        />
      </div>

      <PageSection id="my-memberships" title="Your memberships">
        {memberships.length === 0 ? (
          <EmptyState
            icon={IdCard}
            headingLevel="h3"
            title="No membership linked to this account"
            description="If your club added you as a member, sign in with the email address they have on file. Your membership is linked automatically once that email is confirmed."
          />
        ) : (
          <ul className="grid gap-4 lg:grid-cols-2">
            {memberships.map((m) => (
              <li key={m.memberId}>
                <MembershipSummary membership={m} linkTitle />
              </li>
            ))}
          </ul>
        )}
      </PageSection>
    </Page>
  );
}

export function MemberDashboardSkeleton() {
  return (
    <div role="status" aria-live="polite" className="space-y-8">
      <span className="sr-only">Loading your dashboard…</span>
      <div className="flex items-center gap-4">
        <Skeleton className="size-16 rounded-full" />
        <div className="space-y-2">
          <Skeleton className="h-7 w-48" />
          <Skeleton className="h-4 w-64" />
        </div>
      </div>
      <div className="space-y-4">
        <Skeleton className="h-6 w-48" />
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-64 w-full rounded-xl" />
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      </div>
    </div>
  );
}
