"use client";

import { useActionState, useState } from "react";

import { describedBy, FieldError, FormError } from "@/app/(app)/o/[slug]/_components/form-bits";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PHOTO_MAX_BYTES } from "@/lib/domain/member-portal";

import { updateProfilePhoto, type PhotoState } from "./actions";

type Props = {
  photoUrl: string | null;
  initials: string;
  /** False when no membership is linked yet: there is no member folder to store the photo in. */
  canUpload: boolean;
};

export function PhotoForm({ photoUrl, initials, canUpload }: Props) {
  const [state, formAction, pending] = useActionState(updateProfilePhoto, {} as PhotoState);
  const [fileError, setFileError] = useState<string | null>(null);
  const error = fileError ?? state.error;

  return (
    <form action={formAction} className="space-y-4" noValidate>
      <FormError message={state.message} />
      {state.saved && (
        <p role="status" className="rounded-md border bg-muted px-3 py-2 text-sm">
          {state.saved === "uploaded" ? "Your new photo was saved." : "Your photo was removed."}
        </p>
      )}

      <div className="flex items-center gap-4">
        <Avatar className="size-20 border">
          {photoUrl && <AvatarImage src={photoUrl} alt="Your profile photo" className="object-cover" />}
          <AvatarFallback className="text-xl">{initials}</AvatarFallback>
        </Avatar>
        {photoUrl && (
          <Button type="submit" name="intent" value="remove" variant="outline" size="sm" disabled={pending}>
            Remove photo
          </Button>
        )}
      </div>

      {canUpload ? (
        <>
          <div className="space-y-2">
            <Label htmlFor="photo">{photoUrl ? "Replace photo" : "Upload a photo"}</Label>
            <Input
              id="photo"
              name="photo"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => {
                const file = e.target.files?.[0];
                setFileError(file && file.size > PHOTO_MAX_BYTES ? "The photo must be 2 MB or smaller." : null);
              }}
              aria-invalid={error ? true : undefined}
              aria-describedby={describedBy("photo", !!error, "photo-hint")}
            />
            <p id="photo-hint" className="text-xs text-muted-foreground">
              JPG, PNG or WebP, up to 2 MB. Only you and your club&apos;s officers can see it.
            </p>
            <FieldError id="photo" message={error ?? undefined} />
          </div>
          <Button type="submit" name="intent" value="upload" disabled={pending || !!fileError}>
            {pending ? "Uploading…" : "Upload photo"}
          </Button>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          You can add a photo once a membership is linked to your account.
        </p>
      )}
    </form>
  );
}
