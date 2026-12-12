"use client";

import { useActionState } from "react";
import { Archive, ArchiveRestore } from "lucide-react";

import { setLevelArchived, type ArchiveLevelState } from "@/app/(app)/o/[slug]/levels/actions";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { FormError } from "@/components/form-field";
import { Button } from "@/components/ui/button";

type ArchiveLevelFormProps = {
  slug: string;
  levelId: string;
  levelName: string;
  /** true: the level is active and the button archives it; false: the button restores it. */
  archive: boolean;
};

/** Archive (after a confirmation dialog) or restore a level. There is no delete: members keep archived levels. */
export function ArchiveLevelForm({ slug, levelId, levelName, archive }: ArchiveLevelFormProps) {
  const [state, formAction, pending] = useActionState<ArchiveLevelState, FormData>(
    setLevelArchived.bind(null, slug, levelId, archive),
    {},
  );
  const formId = `archive-level-${levelId}`;

  return (
    <form id={formId} action={formAction} className="space-y-2">
      <FormError message={state.message} />
      {archive ? (
        <ConfirmDialog
          formId={formId}
          state={state}
          pending={pending}
          trigger={
            <>
              <Archive aria-hidden="true" />
              Archive level
            </>
          }
          title={<>Archive the level &ldquo;{levelName}&rdquo;?</>}
          description="It will no longer be offered on the join page. Members on it keep it, and you can restore it later."
          confirmLabel="Archive level"
          pendingLabel="Archiving…"
        />
      ) : (
        <Button type="submit" variant="outline" disabled={pending}>
          <ArchiveRestore aria-hidden="true" />
          {pending ? "Restoring…" : "Restore level"}
        </Button>
      )}
    </form>
  );
}
