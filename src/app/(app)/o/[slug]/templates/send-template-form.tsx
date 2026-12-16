"use client";

import { Send } from "lucide-react";
import { useActionState } from "react";

import { sendTemplateToMember, type SendTemplateState } from "@/app/(app)/o/[slug]/templates/actions";
import { FieldHint } from "@/components/form-field";
import { Notice } from "@/components/notice";
import { TextLink } from "@/components/text-link";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import type { MemberOption } from "@/lib/communications";

/**
 * Queue this template for one member. The server fills the merge fields from the member's record
 * and writes one queued outbox row to the member's own address; nothing reaches a real inbox.
 */
export function SendTemplateForm({
  slug,
  templateId,
  members,
}: {
  slug: string;
  templateId: string;
  members: MemberOption[];
}) {
  const [state, formAction, pending] = useActionState<SendTemplateState, FormData>(
    sendTemplateToMember.bind(null, slug, templateId),
    {},
  );

  return (
    <form action={formAction} className="space-y-3">
      <div className="space-y-2">
        <Label htmlFor="memberId">Member</Label>
        <NativeSelect id="memberId" name="memberId" required defaultValue="" aria-describedby="memberId-hint">
          <option value="" disabled>
            Choose a member
          </option>
          {members.map((member) => (
            <option key={member.id} value={member.id}>
              {member.fullName}
              {member.memberNo ? ` (${member.memberNo})` : ""}
            </option>
          ))}
        </NativeSelect>
        <FieldHint id="memberId-hint">The email goes to the address on the member&apos;s record.</FieldHint>
      </div>
      <Button type="submit" disabled={pending || members.length === 0}>
        <Send aria-hidden="true" />
        {pending ? "Queueing…" : "Queue email"}
      </Button>
      <div aria-live="polite">
        {state.message &&
          (state.ok ? (
            <Notice tone="success">
              {state.message}{" "}
              {state.outboxId && (
                <TextLink tone="inline" href={`/o/${slug}/outbox/${state.outboxId}`}>
                  Open it in the outbox
                </TextLink>
              )}
            </Notice>
          ) : (
            <Notice tone="error">{state.message}</Notice>
          ))}
      </div>
    </form>
  );
}
