"use client";

import Link from "next/link";
import { Send } from "lucide-react";
import { useActionState, useState } from "react";

import {
  saveAnnouncement,
  type AnnouncementFormState,
  type AnnouncementFormValues,
} from "@/app/(app)/o/[slug]/announcements/actions";
import { MergeFieldPicker } from "@/components/communications/merge-field-picker";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { FieldError, FieldHint, FormActions, FormError } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import {
  ANNOUNCEMENT_BODY_MAX_LENGTH,
  ANNOUNCEMENT_SUBJECT_MAX_LENGTH,
  countSegment,
  recipientLabel,
  SEGMENT_STATUSES,
  type SegmentMember,
} from "@/lib/domain/announcement";
import { mergeFieldToken } from "@/lib/domain/email-template";
import { MEMBER_STATUS_LABELS, type MemberStatus } from "@/lib/domain/member-status";

type AnnouncementFormProps = {
  slug: string;
  announcementId: string;
  isNew: boolean;
  initialValues: AnnouncementFormValues;
  levels: { id: string; name: string; active: boolean }[];
  batches: string[];
  members: SegmentMember[];
};

/**
 * Write an announcement and pick its segment (levels, statuses, batch). The recipient count is
 * worked out as you pick, with the same rule the database uses to send. Send asks first and is
 * turned off when the segment has no members.
 */
export function AnnouncementForm(props: AnnouncementFormProps) {
  const [state, formAction, pending] = useActionState<AnnouncementFormState, FormData>(
    saveAnnouncement.bind(null, props.slug, props.announcementId),
    {},
  );
  const values = state.values ?? props.initialValues;
  return (
    <AnnouncementFields
      key={JSON.stringify(values)}
      {...props}
      values={values}
      state={state}
      formAction={formAction}
      pending={pending}
    />
  );
}

function AnnouncementFields({
  slug,
  announcementId,
  isNew,
  values,
  levels,
  batches,
  members,
  state,
  formAction,
  pending,
}: AnnouncementFormProps & {
  values: AnnouncementFormValues;
  state: AnnouncementFormState;
  formAction: (formData: FormData) => void;
  pending: boolean;
}) {
  const [levelIds, setLevelIds] = useState<string[]>(values.levelIds);
  const [statuses, setStatuses] = useState<string[]>(values.statuses);
  const [batch, setBatch] = useState(values.batch);
  const errors = state.errors ?? {};
  const formId = `announcement-${announcementId}`;

  const count = countSegment(members, {
    levelIds,
    statuses: statuses.filter((s): s is MemberStatus => (SEGMENT_STATUSES as readonly string[]).includes(s)),
    batch: batch || null,
  });
  // Archived levels are offered only when the draft already uses them.
  const levelOptions = levels.filter((level) => level.active || levelIds.includes(level.id));
  const toggle = (list: string[], value: string, on: boolean) =>
    on ? [...list.filter((v) => v !== value), value] : list.filter((v) => v !== value);
  const describedBy = (field: string, hint?: string) =>
    [hint, errors[field as keyof typeof errors] ? `${field}-error` : null].filter(Boolean).join(" ") || undefined;

  return (
    <form id={formId} action={formAction} className="space-y-6" noValidate>
      <FormError message={state.message} />

      <div className="space-y-2">
        <Label htmlFor="subject">Subject</Label>
        <Input
          id="subject"
          name="subject"
          defaultValue={values.subject}
          required
          maxLength={ANNOUNCEMENT_SUBJECT_MAX_LENGTH}
          aria-invalid={errors.subject ? true : undefined}
          aria-describedby={describedBy("subject")}
          placeholder="Homecoming on 20 February"
        />
        <FieldError id="subject" message={errors.subject} />
      </div>

      <div className="space-y-2">
        <Label htmlFor="body">Announcement text</Label>
        <Textarea
          id="body"
          name="body"
          defaultValue={values.body}
          required
          rows={8}
          maxLength={ANNOUNCEMENT_BODY_MAX_LENGTH}
          aria-invalid={errors.body ? true : undefined}
          aria-describedby={describedBy("body", "body-hint")}
        />
        <FieldHint id="body-hint">
          Plain text. Merge fields such as {mergeFieldToken("name")} are filled in for each member.
        </FieldHint>
        <FieldError id="body" message={errors.body} />
      </div>

      <MergeFieldPicker targetId="body" targetLabel="Announcement text" />

      <fieldset className="space-y-4 rounded-xl border p-4">
        <legend className="px-1 text-sm font-medium">Who receives it</legend>

        <fieldset className="space-y-2" aria-describedby={describedBy("levelIds", "levelIds-hint")}>
          <legend className="text-sm font-medium">Levels</legend>
          <FieldHint id="levelIds-hint">None ticked: every level.</FieldHint>
          {levelOptions.length === 0 ? (
            <p className="text-sm text-muted-foreground">This organization has no levels yet.</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {levelOptions.map((level) => (
                <label key={level.id} className="flex min-h-11 items-center gap-2 rounded-md border px-3 py-2 text-sm has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50 md:min-h-9">
                  <input
                    type="checkbox"
                    name="levelIds"
                    value={level.id}
                    checked={levelIds.includes(level.id)}
                    onChange={(event) => {
                      const on = event.currentTarget.checked;
                      setLevelIds((list) => toggle(list, level.id, on));
                    }}
                    className="size-4 shrink-0 accent-primary outline-none"
                  />
                  <span className="break-words">
                    {level.name}
                    {!level.active && " (archived)"}
                  </span>
                </label>
              ))}
            </div>
          )}
          <FieldError id="levelIds" message={errors.levelIds} />
        </fieldset>

        <fieldset className="space-y-2" aria-describedby={describedBy("statuses", "statuses-hint")}>
          <legend className="text-sm font-medium">Statuses</legend>
          <FieldHint id="statuses-hint">None ticked: every member except rejected and archived ones.</FieldHint>
          <div className="grid gap-2 sm:grid-cols-3">
            {SEGMENT_STATUSES.map((status) => (
              <label key={status} className="flex min-h-11 items-center gap-2 rounded-md border px-3 py-2 text-sm has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50 md:min-h-9">
                <input
                  type="checkbox"
                  name="statuses"
                  value={status}
                  checked={statuses.includes(status)}
                  onChange={(event) => {
                    const on = event.currentTarget.checked;
                    setStatuses((list) => toggle(list, status, on));
                  }}
                  className="size-4 shrink-0 accent-primary outline-none"
                />
                {MEMBER_STATUS_LABELS[status]}
              </label>
            ))}
          </div>
          <FieldError id="statuses" message={errors.statuses} />
        </fieldset>

        <div className="space-y-2">
          <Label htmlFor="batch">Batch</Label>
          <NativeSelect
            id="batch"
            name="batch"
            value={batch}
            onChange={(event) => setBatch(event.currentTarget.value)}
            aria-invalid={errors.batch ? true : undefined}
            aria-describedby={describedBy("batch")}
            className="sm:max-w-64"
          >
            <option value="">Every batch</option>
            {/* Keep a saved batch that no member has any more, so the draft is shown as saved. */}
            {(batch && !batches.includes(batch) ? [batch, ...batches] : batches).map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </NativeSelect>
          <FieldError id="batch" message={errors.batch} />
        </div>

        <p aria-live="polite" className="rounded-md bg-muted px-3 py-2 text-sm">
          <span className="font-medium">Recipients: {recipientLabel(count)}</span>
          {count === 0 && " in this segment. Send is turned off until at least one member matches."}
        </p>
      </fieldset>

      <FormActions>
        <ConfirmDialog
          formId={formId}
          state={state}
          pending={pending}
          triggerVariant="default"
          triggerDisabled={count === 0}
          trigger={
            <>
              <Send aria-hidden="true" />
              {count === 0 ? "Send" : `Send to ${recipientLabel(count).toLowerCase()}`}
            </>
          }
          title="Send this announcement?"
          description={`It goes to ${recipientLabel(count).toLowerCase()} now: one email each in the outbox (simulated, nothing reaches a real inbox), and members see it in their portal. A sent announcement cannot be changed.`}
          confirmLabel="Send announcement"
          pendingLabel="Sending…"
          confirmVariant="default"
          confirmName="intent"
          confirmValue="send"
        />
        <Button type="submit" name="intent" value="draft" variant="outline" disabled={pending}>
          {pending ? "Saving…" : isNew ? "Save draft" : "Save changes"}
        </Button>
        <Button asChild variant="outline">
          <Link href={`/o/${slug}/announcements`}>Cancel</Link>
        </Button>
      </FormActions>
    </form>
  );
}
