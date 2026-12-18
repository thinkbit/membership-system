import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight } from "lucide-react";

import { avatarKey } from "@/components/brand/illustrated-avatar";
import { Page, PageHeader } from "@/components/page";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireUser } from "@/lib/auth/session";
import { initials } from "@/lib/domain/member-portal";
import { getMyPortalMemberships, getMyProfile, getProfilePhotoUrl } from "@/lib/member-portal";

import { PhotoForm } from "./photo-form";
import { ProfileForm } from "./profile-form";

export const metadata: Metadata = { title: "Profile" };

export default async function ProfilePage() {
  const user = await requireUser();
  const [profile, memberships] = await Promise.all([getMyProfile(), getMyPortalMemberships()]);
  const photoUrl = await getProfilePhotoUrl(profile.photoPath);
  const name = profile.displayName ?? user.name;

  return (
    <Page width="form">
      <PageHeader
        breadcrumbs={[{ label: "Dashboard", href: "/" }, { label: "Profile" }]}
        title="Profile"
        description={<span className="break-all">Signed in as {profile.email}</span>}
      />

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Photo</h2>
          </CardTitle>
          <CardDescription>Shown on your dashboard.</CardDescription>
        </CardHeader>
        <CardContent>
          <PhotoForm
            photoUrl={photoUrl}
            initials={initials(name)}
            avatarSeed={avatarKey({ id: user.id, email: user.email, name })}
            canUpload={memberships.length > 0}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Your details</h2>
          </CardTitle>
          <CardDescription>Your name and phone number for your club&apos;s officers.</CardDescription>
        </CardHeader>
        <CardContent>
          <ProfileForm initial={{ displayName: profile.displayName ?? "", phone: profile.phone ?? "" }} />
        </CardContent>
      </Card>

      {memberships.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>
              <h2>Member directory</h2>
            </CardTitle>
            <CardDescription>
              Choose for each club whether you are listed in its member directory and which details are shown.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="divide-y rounded-md border">
              {memberships.map((m) => (
                <li key={m.memberId}>
                  <Link
                    href={`/memberships/${m.memberId}/directory/settings`}
                    className="flex min-h-11 items-center justify-between gap-3 px-3 py-2 text-sm outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  >
                    <span className="min-w-0">
                      <span className="block font-medium break-words">{m.orgName}</span>
                      <span className="block text-xs text-muted-foreground">
                        {m.directoryEnabled ? "Directory on" : "Directory not turned on yet"}
                      </span>
                    </span>
                    <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  </Link>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </Page>
  );
}
