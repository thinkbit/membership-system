"use client";

import { useActionState } from "react";

import { FormError } from "@/app/(app)/o/[slug]/_components/form-bits";
import { Button } from "@/components/ui/button";

import { saveDirectorySetting, type DirectorySettingState } from "./directory-actions";

type Props = { slug: string; enabled: boolean };

/** Owners and admins turn the member directory on or off (MEM-08-5). Off by default. */
export function DirectorySettingForm({ slug, enabled }: Props) {
  const [state, formAction, pending] = useActionState(saveDirectorySetting.bind(null, slug), {} as DirectorySettingState);

  return (
    <form action={formAction} className="space-y-4" noValidate>
      <FormError message={state.message} />
      <div className="flex items-start gap-3">
        <input
          id="directory_enabled"
          name="directory_enabled"
          type="checkbox"
          defaultChecked={enabled}
          aria-describedby="directory_enabled-hint"
          className="mt-0.5 size-5 shrink-0 accent-primary outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        />
        <div className="space-y-1">
          <label htmlFor="directory_enabled" className="text-sm font-medium">
            Turn on the member directory
          </label>
          <p id="directory_enabled-hint" className="text-xs text-muted-foreground">
            Members in good standing can then search it in their portal, and it is shown at /o/{slug}/directory. Only
            members who opt in are listed, with only the details they choose; email and phone never appear on the public
            page.
          </p>
        </div>
      </div>
      <Button type="submit" disabled={pending} className="h-11 w-full sm:h-9 sm:w-auto">
        {pending ? "Saving…" : "Save directory setting"}
      </Button>
    </form>
  );
}
