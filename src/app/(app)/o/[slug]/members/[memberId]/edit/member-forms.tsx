"use client";

import Link from "next/link";
import { useActionState } from "react";

import {
  saveMemberDetails,
  saveMemberStatus,
  type DetailsFormState,
  type DetailsFormValues,
  type StatusFormState,
  type StatusFormValues,
} from "@/app/(app)/o/[slug]/members/actions";
import { FieldError, FieldHint, fieldAria, FormActions, FormError } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { STATUS_REASON_MAX_LENGTH } from "@/lib/domain/member-edit";
import { IMPORT_BATCH_MAX_LENGTH, IMPORT_NAME_MAX_LENGTH } from "@/lib/domain/member-import";

export function MemberDetailsForm({
  slug,
  memberId,
  cancelHref,
  levels,
  initialValues,
  accountLinked,
}: {
  slug: string;
  memberId: string;
  cancelHref: string;
  levels: { id: string; name: string }[];
  initialValues: DetailsFormValues;
  accountLinked: boolean;
}) {
  const [state, formAction, pending] = useActionState<DetailsFormState, FormData>(
    saveMemberDetails.bind(null, slug, memberId),
    {},
  );
  const values = state.values ?? initialValues;
  const errors = state.errors ?? {};

  return (
    // key: re-mount with the submitted values after a refused save, so nothing typed is lost.
    <form key={JSON.stringify(values)} action={formAction} className="space-y-6" noValidate>
      <FormError message={state.message} />

      <div className="space-y-2">
        <Label htmlFor="full_name">Full name</Label>
        <Input
          id="full_name"
          name="full_name"
          defaultValue={values.full_name}
          maxLength={IMPORT_NAME_MAX_LENGTH}
          autoComplete="off"
          required
          {...fieldAria("full_name", { error: errors.full_name })}
        />
        <FieldError id="full_name" message={errors.full_name} />
      </div>

      <div className="space-y-2">
        <Label htmlFor="email">Email address</Label>
        <Input
          id="email"
          name="email"
          type="email"
          defaultValue={values.email}
          autoComplete="off"
          required
          {...fieldAria("email", { hint: true, error: errors.email })}
        />
        <FieldHint id="email-hint">
          {accountLinked
            ? "This member already signed in with their account. Changing the email here does not change their sign-in email."
            : "The member claims this record when they sign in with this email."}
        </FieldHint>
        <FieldError id="email" message={errors.email} />
      </div>

      <div className="space-y-2">
        <Label htmlFor="level_id">Level</Label>
        <NativeSelect id="level_id" name="level_id" defaultValue={values.level_id} {...fieldAria("level_id", { error: errors.level_id })}>
          {levels.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </NativeSelect>
        <FieldError id="level_id" message={errors.level_id} />
      </div>

      <div className="space-y-2">
        <Label htmlFor="batch">Batch (optional)</Label>
        <Input
          id="batch"
          name="batch"
          defaultValue={values.batch}
          maxLength={IMPORT_BATCH_MAX_LENGTH}
          autoComplete="off"
          placeholder="2010"
          {...fieldAria("batch", { hint: true, error: errors.batch })}
        />
        <FieldHint id="batch-hint">For example the graduation year. Up to {IMPORT_BATCH_MAX_LENGTH} characters.</FieldHint>
        <FieldError id="batch" message={errors.batch} />
      </div>

      <FormActions>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save changes"}
        </Button>
        <Button asChild variant="outline">
          <Link href={cancelHref}>Cancel</Link>
        </Button>
      </FormActions>
    </form>
  );
}

export function MemberStatusForm({
  slug,
  memberId,
  cancelHref,
  statusOptions,
  initialValues,
}: {
  slug: string;
  memberId: string;
  cancelHref: string;
  statusOptions: { value: string; label: string }[];
  initialValues: StatusFormValues;
}) {
  const [state, formAction, pending] = useActionState<StatusFormState, FormData>(
    saveMemberStatus.bind(null, slug, memberId),
    {},
  );
  const values = state.values ?? initialValues;
  const errors = state.errors ?? {};
  const terminal = statusOptions.length === 1;

  return (
    <form key={JSON.stringify(values)} action={formAction} className="space-y-6" noValidate>
      <FormError message={state.message} />

      <div className="space-y-2">
        <Label htmlFor="status">Status</Label>
        <NativeSelect id="status" name="status" defaultValue={values.status} {...fieldAria("status", { hint: true, error: errors.status })}>
          {statusOptions.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </NativeSelect>
        <FieldHint id="status-hint">
          {terminal
            ? "This status is final: it cannot change any more. You can still correct the dates."
            : "Only the next steps the membership lifecycle allows are listed."}
        </FieldHint>
        <FieldError id="status" message={errors.status} />
      </div>

      <div className="space-y-2">
        <Label htmlFor="reason">Reason for the status change</Label>
        <Textarea
          id="reason"
          name="reason"
          rows={3}
          defaultValue={values.reason}
          maxLength={STATUS_REASON_MAX_LENGTH}
          placeholder="Paid in cash at the general assembly"
          {...fieldAria("reason", { hint: true, error: errors.reason })}
        />
        <FieldHint id="reason-hint">Required when the status changes. Shown in the status history.</FieldHint>
        <FieldError id="reason" message={errors.reason} />
      </div>

      <div className="grid gap-6 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="joined_on">Joined</Label>
          <Input id="joined_on" name="joined_on" type="date" defaultValue={values.joined_on} {...fieldAria("joined_on", { error: errors.joined_on })} />
          <FieldError id="joined_on" message={errors.joined_on} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="expires_on">Expires</Label>
          <Input
            id="expires_on"
            name="expires_on"
            type="date"
            defaultValue={values.expires_on}
            {...fieldAria("expires_on", { hint: true, error: errors.expires_on })}
          />
          <FieldHint id="expires_on-hint">Leave empty for no expiry (lifetime levels).</FieldHint>
          <FieldError id="expires_on" message={errors.expires_on} />
        </div>
      </div>

      <FormActions>
        <Button type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save changes"}
        </Button>
        <Button asChild variant="outline">
          <Link href={cancelHref}>Cancel</Link>
        </Button>
      </FormActions>
    </form>
  );
}
