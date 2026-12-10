"use client";

import { useActionState, useEffect, useRef } from "react";

import { FormError } from "@/app/(app)/o/[slug]/_components/form-bits";
import { Button } from "@/components/ui/button";
import type { DirectoryFieldKey, DirectoryFieldOption } from "@/lib/domain/member-directory";

import { saveDirectorySettings, type DirectorySettingsState } from "./actions";

type Props = {
  memberId: string;
  orgName: string;
  options: DirectoryFieldOption[];
  initial: { optIn: boolean; fields: DirectoryFieldKey[] };
};

const checkboxClass =
  "mt-0.5 size-5 shrink-0 accent-primary outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50";

/**
 * The member's own directory choices (MEM-08-5): opt in or out, and which values to show. Plain
 * checkboxes with labels, so everything works with Tab and Space; after saving, focus moves to
 * the result message.
 */
export function DirectorySettingsForm({ memberId, orgName, options, initial }: Props) {
  const [state, formAction, pending] = useActionState(saveDirectorySettings.bind(null, memberId), {} as DirectorySettingsState);
  const values = state.values ?? initial;
  const chosen = new Set<string>(values.fields);
  const savedRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (state.saved) savedRef.current?.focus();
  }, [state]);

  return (
    // key: re-mount the checkboxes with the saved values after each submit.
    <form key={JSON.stringify(values)} action={formAction} className="space-y-6" noValidate>
      <FormError message={state.message} />
      {state.saved && (
        <p
          ref={savedRef}
          tabIndex={-1}
          role="status"
          className="rounded-md border bg-muted px-3 py-2 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {values.optIn
            ? "Saved. You are listed in the directory with the details you chose."
            : "Saved. You are not listed in the directory."}
        </p>
      )}

      <div className="flex items-start gap-3 rounded-md border p-3">
        <input
          id="opt_in"
          name="opt_in"
          type="checkbox"
          defaultChecked={values.optIn}
          aria-describedby="opt_in-hint"
          className={checkboxClass}
        />
        <div className="space-y-1">
          <label htmlFor="opt_in" className="text-sm font-medium">
            List me in the {orgName} member directory
          </label>
          <p id="opt_in-hint" className="text-xs text-muted-foreground">
            Your name is shown to other members in good standing and on the club&apos;s public directory page, with
            only the details you tick below. Untick this at any time to be removed straight away.
          </p>
        </div>
      </div>

      <fieldset className="space-y-3" aria-describedby="fields-hint">
        <legend className="text-sm font-medium">Details to show with your name</legend>
        <p id="fields-hint" className="text-xs text-muted-foreground">
          Email and phone number are shown to signed-in members only, never on the public page. Nothing is shown
          while you are not listed.
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          {options.map((option) => {
            const id = `field-${option.key.replace(/[^a-z0-9-]/gi, "-")}`;
            return (
              <div key={option.key} className="flex items-start gap-3 rounded-md border px-3 py-2">
                <input
                  id={id}
                  name="fields"
                  type="checkbox"
                  value={option.key}
                  defaultChecked={chosen.has(option.key)}
                  className={checkboxClass}
                />
                <label htmlFor={id} className="text-sm">
                  {option.label}
                  {option.membersOnly && <span className="block text-xs text-muted-foreground">Members only</span>}
                </label>
              </div>
            );
          })}
        </div>
      </fieldset>

      <Button type="submit" disabled={pending} className="h-11 w-full sm:h-9 sm:w-auto">
        {pending ? "Saving…" : "Save directory settings"}
      </Button>
    </form>
  );
}
