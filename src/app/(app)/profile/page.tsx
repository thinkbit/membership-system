import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";

import { Button } from "@/components/ui/button";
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
    <div className="mx-auto w-full max-w-2xl space-y-6">
      <Button asChild variant="ghost" size="sm" className="-ml-2">
        <Link href="/">
          <ArrowLeft aria-hidden="true" />
          Back to dashboard
        </Link>
      </Button>

      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Profile</h1>
        <p className="text-sm text-muted-foreground break-all">Signed in as {profile.email}</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Photo</h2>
          </CardTitle>
          <CardDescription>Shown on your dashboard.</CardDescription>
        </CardHeader>
        <CardContent>
          <PhotoForm photoUrl={photoUrl} initials={initials(name)} canUpload={memberships.length > 0} />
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
    </div>
  );
}
