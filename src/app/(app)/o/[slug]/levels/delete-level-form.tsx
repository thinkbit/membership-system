"use client";

import { useActionState } from "react";

import { deleteLevel, type DeleteLevelState } from "@/app/(app)/o/[slug]/levels/actions";
import { Button } from "@/components/ui/button";

export function DeleteLevelForm({ slug, levelId, levelName }: { slug: string; levelId: string; levelName: string }) {
  const [state, formAction, pending] = useActionState<DeleteLevelState, FormData>(
    deleteLevel.bind(null, slug, levelId),
    {},
  );

  return (
    <form
      action={formAction}
      onSubmit={(event) => {
        if (!window.confirm(`Delete the level "${levelName}"? This cannot be undone.`)) event.preventDefault();
      }}
      className="space-y-2"
    >
      {state.message && (
        <p role="alert" className="text-sm text-destructive">
          {state.message}
        </p>
      )}
      <Button type="submit" variant="destructive" disabled={pending}>
        {pending ? "Deleting…" : "Delete level"}
      </Button>
    </form>
  );
}
