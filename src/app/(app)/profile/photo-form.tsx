"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Trash2, Upload } from "lucide-react";

import { describedBy, FieldError, FieldHint, FormActions, FormError } from "@/components/form-field";
import { Notice } from "@/components/notice";
import { IllustratedAvatar } from "@/components/brand/illustrated-avatar";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PHOTO_MAX_BYTES } from "@/lib/domain/member-portal";

import { updateProfilePhoto, type PhotoState } from "./actions";

type Props = {
  photoUrl: string | null;
  initials: string;
  /** The avatar seed (from `avatarKey`), so the drawn avatar matches the one in the header. */
  avatarSeed?: string;
  /** False when no membership is linked yet: there is no member folder to store the photo in. */
  canUpload: boolean;
};

export function PhotoForm({ photoUrl, initials, avatarSeed, canUpload }: Props) {
  const [state, formAction, pending] = useActionState(updateProfilePhoto, {} as PhotoState);
  const [fileError, setFileError] = useState<string | null>(null);
  const error = fileError ?? state.error;
  const fileRef = useRef<HTMLInputElement>(null);
  const savedRef = useRef<HTMLDivElement>(null);

  // Keyboard users land on the result: the file field when it was refused, else the message.
  useEffect(() => {
    if (state.error) fileRef.current?.focus();
    else if (state.saved) savedRef.current?.focus();
  }, [state]);

  return (
    <div className="space-y-4">
      <FormError message={state.message} />
      {state.saved && (
        <Notice ref={savedRef} tabIndex={-1} tone="success">
          {state.saved === "uploaded" ? "Your new photo was saved." : "Your photo was removed."}
        </Notice>
      )}

      <div className="flex flex-wrap items-center gap-4">
        <Avatar className="size-20 border">
          {photoUrl && <AvatarImage src={photoUrl} alt="Your profile photo" className="object-cover" />}
          <AvatarFallback className="bg-transparent">
            <IllustratedAvatar seed={avatarSeed ?? initials} className="size-full" />
            <span className="sr-only">{initials}</span>
          </AvatarFallback>
        </Avatar>
        {/* Its own form, so Enter in the upload form can never remove the photo. */}
        {photoUrl && (
          <form action={formAction}>
            <input type="hidden" name="intent" value="remove" />
            <Button type="submit" variant="outline" className="h-11 sm:h-9" disabled={pending}>
              <Trash2 aria-hidden="true" />
              Remove photo
            </Button>
          </form>
        )}
      </div>

      {canUpload ? (
        <form action={formAction} className="space-y-4" noValidate>
          <input type="hidden" name="intent" value="upload" />
          <div className="space-y-2">
            <Label htmlFor="photo">{photoUrl ? "Replace photo" : "Upload a photo"}</Label>
            <Input
              ref={fileRef}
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
              className="h-11 sm:h-9"
            />
            <FieldHint id="photo-hint">
              JPG, PNG or WebP, up to 2 MB. Only you and your club&apos;s officers can see it.
            </FieldHint>
            <FieldError id="photo" message={error ?? undefined} />
          </div>
          <FormActions>
            <Button type="submit" className="h-11 sm:h-9" disabled={pending || !!fileError}>
              <Upload aria-hidden="true" />
              {pending ? "Saving…" : "Upload photo"}
            </Button>
          </FormActions>
        </form>
      ) : (
        <p className="text-sm text-muted-foreground">You can add a photo once a membership is linked to your account.</p>
      )}
    </div>
  );
}
