"use client";

import { Button } from "@/components/ui/button";
import { MERGE_FIELD_LABELS, MERGE_FIELDS, mergeFieldToken, type MergeField } from "@/lib/domain/email-template";

type MergeFieldPickerProps = {
  /** id of the textarea (or input) the field is inserted into. */
  targetId: string;
  /** Visible name of that field, e.g. "Email text". */
  targetLabel: string;
};

/**
 * MEM-09-4: a labelled group of buttons that insert a merge field such as {{name}} at the cursor
 * of a text field (replacing any selected text), so officers do not have to type the braces.
 * Works with controlled and uncontrolled fields (the change fires an input event) and can be undone
 * with Ctrl+Z where the browser supports it.
 */
export function MergeFieldPicker({ targetId, targetLabel }: MergeFieldPickerProps) {
  const labelId = `${targetId}-merge-fields-label`;
  const hintId = `${targetId}-merge-fields-hint`;

  function insert(field: MergeField) {
    const target = document.getElementById(targetId);
    if (!(target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement)) return;
    const token = mergeFieldToken(field);
    const start = target.selectionStart ?? target.value.length;
    const end = target.selectionEnd ?? start;
    target.focus();
    target.setSelectionRange(start, end);
    // execCommand keeps the insert in the browser's undo history (Ctrl+Z) and fires a real input
    // event. It is deprecated, so fall back to setRangeText where a browser no longer supports it.
    if (!document.execCommand?.("insertText", false, token)) {
      target.setRangeText(token, start, end, "end");
      target.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }

  return (
    <div role="group" aria-labelledby={labelId} aria-describedby={hintId} className="space-y-2">
      <div className="space-y-1">
        <p id={labelId} className="text-sm font-medium">
          Insert a merge field
        </p>
        <p id={hintId} className="text-xs text-muted-foreground">
          Adds the field where the cursor is in the {targetLabel.toLowerCase()}. It is filled in for each member.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {MERGE_FIELDS.map((field) => (
          <Button key={field} type="button" variant="outline" size="sm" onClick={() => insert(field)}>
            <code className="font-mono">{mergeFieldToken(field)}</code>
            <span className="text-muted-foreground">{MERGE_FIELD_LABELS[field].label}</span>
          </Button>
        ))}
      </div>
    </div>
  );
}
