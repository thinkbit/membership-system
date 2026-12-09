"use client";

import { useActionState } from "react";
import { Archive, ArchiveRestore } from "lucide-react";

import { setLevelArchived, type ArchiveLevelState } from "@/app/(app)/o/[slug]/levels/actions";
import { Button } from "@/components/ui/button";

type ArchiveLevelFormProps = {
  slug: string;
  levelId: string;
  levelName: string;
  /** true: the level is active and the button archives it; false: the button restores it. */
  archive: boolean;
};

/** Archive or restore a level. There is no delete: members keep archived levels. */
export function ArchiveLevelForm({ slug, levelId, levelName, archive }: ArchiveLevelFormProps) {
  const [state, formAction, pending] = useActionState<ArchiveLevelState, FormData>(
    setLevelArchived.bind(null, slug, levelId, archive),
    {},
  );

  return (
    <form
      action={formAction}
      onSubmit={(event) => {
        if (
          archive &&
          !window.confirm(
            `Archive the level "${levelName}"? It will no longer be offered on the join page. Members on it keep it.`,
          )
        ) {
          event.preventDefault();
        }
      }}
      className="space-y-2"
    >
      {state.message && (
        <p role="alert" className="text-sm text-destructive">
          {state.message}
        </p>
      )}
      <Button type="submit" variant="outline" disabled={pending}>
        {archive ? <Archive aria-hidden="true" /> : <ArchiveRestore aria-hidden="true" />}
        {pending ? (archive ? "Archiving…" : "Restoring…") : archive ? "Archive level" : "Restore level"}
      </Button>
    </form>
  );
}
