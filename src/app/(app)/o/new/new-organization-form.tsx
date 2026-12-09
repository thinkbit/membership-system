"use client";

import { useActionState, useState } from "react";

import { createOrganization, type CreateOrganizationState } from "@/app/(app)/o/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SLUG_MAX_LENGTH, slugify } from "@/lib/domain/organization";

const initialState: CreateOrganizationState = {};

export function NewOrganizationForm() {
  const [state, formAction, pending] = useActionState(createOrganization, initialState);
  const [name, setName] = useState(state.values?.name ?? "");
  const [slug, setSlug] = useState(state.values?.slug ?? "");
  const [slugEdited, setSlugEdited] = useState(false);

  const nameError = state.errors?.name;
  const slugError = state.errors?.slug;

  return (
    <form action={formAction} className="space-y-5" noValidate>
      {state.message && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {state.message}
        </p>
      )}

      <div className="space-y-2">
        <Label htmlFor="name">Organization name</Label>
        <Input
          id="name"
          name="name"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (!slugEdited) setSlug(slugify(e.target.value));
          }}
          autoComplete="organization"
          maxLength={200}
          required
          aria-invalid={nameError ? true : undefined}
          aria-describedby={nameError ? "name-error" : undefined}
          placeholder="Sample Alumni Association"
        />
        {nameError && (
          <p id="name-error" role="alert" className="text-sm text-destructive">
            {nameError}
          </p>
        )}
      </div>

      <div className="space-y-2">
        <Label htmlFor="slug">URL name</Label>
        <Input
          id="slug"
          name="slug"
          value={slug}
          onChange={(e) => {
            setSlug(e.target.value);
            setSlugEdited(true);
          }}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          maxLength={SLUG_MAX_LENGTH}
          required
          aria-invalid={slugError ? true : undefined}
          aria-describedby={slugError ? "slug-error slug-hint" : "slug-hint"}
          placeholder="sample-alumni"
        />
        <p id="slug-hint" className="text-xs text-muted-foreground">
          Your space will live at /o/{slug || "your-name"}. 3 to 63 lowercase letters, numbers and hyphens.
        </p>
        {slugError && (
          <p id="slug-error" role="alert" className="text-sm text-destructive">
            {slugError}
          </p>
        )}
      </div>

      <Button type="submit" disabled={pending} className="w-full sm:w-auto">
        {pending ? "Creating…" : "Create organization"}
      </Button>
    </form>
  );
}
