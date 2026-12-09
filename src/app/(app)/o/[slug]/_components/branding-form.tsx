"use client";

import Link from "next/link";
import { useActionState, useState } from "react";

import { saveBranding, type BrandingState, type FormMode } from "@/app/(app)/o/[slug]/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { isHexColor, LOGO_MAX_BYTES, readableTextColor } from "@/lib/domain/organization-settings";
import { describedBy, FieldError, FormError } from "./form-bits";

type Props = {
  slug: string;
  mode: FormMode;
  /** Settings page only: also edit the organization name. */
  showName?: boolean;
  initial: { name: string; primaryColor: string | null; logoUrl: string | null };
  /** Wizard only: where "Skip" goes. */
  skipHref?: string;
};

const FALLBACK_PICKER_COLOR = "#2457d6";

export function BrandingForm({ slug, mode, showName = false, initial, skipHref }: Props) {
  const [state, formAction, pending] = useActionState(saveBranding.bind(null, slug, mode), {} as BrandingState);
  const errors = state.errors ?? {};

  const [name, setName] = useState(state.values?.name ?? initial.name);
  const [color, setColor] = useState(state.values?.primary_color ?? initial.primaryColor ?? "");
  const [fileError, setFileError] = useState<string | null>(null);

  const previewColor = isHexColor(color.trim()) ? color.trim() : null;

  return (
    <form action={formAction} className="space-y-6" noValidate>
      <FormError message={state.message} />

      {showName && (
        <div className="space-y-2">
          <Label htmlFor="name">Organization name</Label>
          <Input
            id="name"
            name="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={200}
            required
            autoComplete="organization"
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={describedBy("name", !!errors.name)}
          />
          <FieldError id="name" message={errors.name} />
        </div>
      )}

      <div className="space-y-2">
        <Label htmlFor="logo">Logo</Label>
        {initial.logoUrl && (
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- small user-uploaded logo from Supabase Storage */}
            <img src={initial.logoUrl} alt="Current logo" width={56} height={56} className="size-14 rounded-lg border bg-white object-contain p-0.5" />
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="remove_logo" className="size-4 accent-primary" />
              Remove current logo
            </label>
          </div>
        )}
        <Input
          id="logo"
          name="logo"
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={(e) => {
            const file = e.target.files?.[0];
            setFileError(file && file.size > LOGO_MAX_BYTES ? "The logo must be 2 MB or smaller." : null);
          }}
          aria-invalid={errors.logo || fileError ? true : undefined}
          aria-describedby={describedBy("logo", !!(errors.logo || fileError), "logo-hint")}
        />
        <p id="logo-hint" className="text-xs text-muted-foreground">
          JPG, PNG or WebP, up to 2 MB. {initial.logoUrl ? "Choose a file to replace the current logo." : "Optional."}
        </p>
        <FieldError id="logo" message={errors.logo ?? fileError ?? undefined} />
      </div>

      <div className="space-y-2">
        <Label htmlFor="primary_color">Brand colour</Label>
        <div className="flex items-center gap-2">
          <input
            type="color"
            aria-label="Pick a brand colour"
            value={previewColor ?? FALLBACK_PICKER_COLOR}
            onChange={(e) => setColor(e.target.value)}
            className="h-9 w-12 shrink-0 cursor-pointer rounded-md border border-input bg-transparent p-1 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          />
          <Input
            id="primary_color"
            name="primary_color"
            value={color}
            onChange={(e) => setColor(e.target.value)}
            placeholder="#1d4ed8"
            maxLength={7}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className="max-w-40 font-mono"
            aria-invalid={errors.primary_color ? true : undefined}
            aria-describedby={describedBy("primary_color", !!errors.primary_color, "primary_color-hint")}
          />
        </div>
        <p id="primary_color-hint" className="text-xs text-muted-foreground">
          A 6-digit hex value such as #1d4ed8. Leave empty to use the default colour.
        </p>
        <FieldError id="primary_color" message={errors.primary_color} />
        <div
          className={previewColor ? "rounded-lg px-4 py-3 text-sm font-medium" : "rounded-lg bg-brand px-4 py-3 text-sm font-medium text-brand-foreground"}
          style={previewColor ? { backgroundColor: previewColor, color: readableTextColor(previewColor) } : undefined}
          aria-label="Header preview"
        >
          {(showName ? name : initial.name) || "Your organization"}
        </div>
      </div>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center">
        {skipHref && (
          <Button asChild variant="ghost">
            <Link href={skipHref}>Skip for now</Link>
          </Button>
        )}
        <Button type="submit" disabled={pending || !!fileError} className="sm:ml-auto">
          {pending ? "Saving…" : mode === "wizard" ? "Save and continue" : "Save changes"}
        </Button>
      </div>
    </form>
  );
}
