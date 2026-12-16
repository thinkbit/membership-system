"use client";

import { useActionState, useState } from "react";

import { createOrganization, type CreateOrganizationState } from "@/app/(app)/o/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SLUG_MAX_LENGTH, slugify } from "@/lib/domain/organization";
import { FieldError, FieldHint, FormActions, FormError } from "@/components/form-field";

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
      <FormError message={state.message} />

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
        <FieldError id="name" message={nameError} />
      </div>

      <div className="space-y-2">
        <Label htmlFor="slug">Web address</Label>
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
        <FieldHint id="slug-hint">
          Your page will be at /o/{slug || "your-name"}. Use 3 to 63 lowercase letters, numbers and hyphens. You cannot change it later.
        </FieldHint>
        <FieldError id="slug" message={slugError} />
      </div>

      <FormActions>
        <Button type="submit" disabled={pending} className="h-11 sm:h-9">
          {pending ? "Creating…" : "Create organization"}
        </Button>
      </FormActions>
    </form>
  );
}
