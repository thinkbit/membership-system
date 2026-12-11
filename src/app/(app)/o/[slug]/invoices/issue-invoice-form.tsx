"use client";

import { CircleCheck, FilePlus2 } from "lucide-react";
import { useActionState, useRef } from "react";

import { describedBy, FieldError, FormError } from "@/app/(app)/o/[slug]/_components/form-bits";
import { issueInvoice, type IssueInvoiceState } from "@/app/(app)/o/[slug]/invoices/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { IssueInvoiceValues } from "@/lib/domain/invoices";
import { formatPhp } from "@/lib/domain/money";
import type { BillableMember } from "@/lib/invoices";

const selectClass =
  "h-11 w-full rounded-md border border-input bg-transparent px-3 py-1 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:h-9 md:text-sm dark:bg-input/30";

type Props = {
  slug: string;
  members: BillableMember[];
  /** Default dates (Manila): due in 14 days, period starts today. */
  defaults: Pick<IssueInvoiceValues, "due_on" | "period_start">;
};

/** Pesos for the amount field, without the ₱ sign: 125050 -> "1,250.50". */
function amountText(centavos: number): string {
  return formatPhp(centavos).replace("₱", "");
}

/**
 * Issue an invoice to one member. Choosing a member fills in their level's dues when the amount
 * field is empty. The server validates everything again (issueInvoice + membership.issue_invoice).
 */
export function IssueInvoiceForm({ slug, members, defaults }: Props) {
  const [state, formAction, pending] = useActionState<IssueInvoiceState, FormData>(issueInvoice.bind(null, slug), {});
  const amountRef = useRef<HTMLInputElement>(null);
  const errors = state.errors ?? {};
  // After a successful issue the form starts empty again (values only come back on errors).
  const values: IssueInvoiceValues = state.values ?? {
    member_id: "",
    amount: "",
    due_on: defaults.due_on,
    period_start: defaults.period_start,
    period_end: "",
  };

  return (
    <form key={JSON.stringify(state)} action={formAction} className="space-y-4" noValidate>
      <FormError message={state.ok ? undefined : state.message} />
      <div aria-live="polite">
        {state.ok && state.message && (
          <p role="status" className="flex items-start gap-2 rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-sm">
            <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
            {state.message}
          </p>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="member_id">Member</Label>
          <select
            id="member_id"
            name="member_id"
            defaultValue={values.member_id}
            className={selectClass}
            aria-invalid={errors.member_id ? true : undefined}
            aria-describedby={describedBy("member_id", !!errors.member_id)}
            onChange={(e) => {
              const member = members.find((m) => m.id === e.target.value);
              const input = amountRef.current;
              if (input && !input.value.trim() && member?.duesCentavos) input.value = amountText(member.duesCentavos);
            }}
          >
            <option value="">Choose a member…</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.fullName}
                {m.memberNo ? ` (${m.memberNo})` : ""}
              </option>
            ))}
          </select>
          <FieldError id="member_id" message={errors.member_id} />
        </div>

        <div className="space-y-2">
          <Label htmlFor="amount">Amount (₱)</Label>
          <Input
            ref={amountRef}
            id="amount"
            name="amount"
            defaultValue={values.amount}
            inputMode="decimal"
            autoComplete="off"
            placeholder="1,250.50"
            className="h-11 sm:h-9"
            aria-invalid={errors.amount ? true : undefined}
            aria-describedby={describedBy("amount", !!errors.amount, "amount-hint")}
          />
          <p id="amount-hint" className="text-xs text-muted-foreground">
            In pesos, up to 2 decimals. Filled in from the member&apos;s level dues when empty.
          </p>
          <FieldError id="amount" message={errors.amount} />
        </div>

        <div className="space-y-2">
          <Label htmlFor="due_on">Due date</Label>
          <Input
            id="due_on"
            name="due_on"
            type="date"
            defaultValue={values.due_on}
            className="h-11 sm:h-9"
            aria-invalid={errors.due_on ? true : undefined}
            aria-describedby={describedBy("due_on", !!errors.due_on)}
          />
          <FieldError id="due_on" message={errors.due_on} />
        </div>

        <div className="space-y-2">
          <Label htmlFor="period_start">Period starts</Label>
          <Input
            id="period_start"
            name="period_start"
            type="date"
            defaultValue={values.period_start}
            className="h-11 sm:h-9"
            aria-invalid={errors.period_start ? true : undefined}
            aria-describedby={describedBy("period_start", !!errors.period_start, "period-hint")}
          />
          <FieldError id="period_start" message={errors.period_start} />
        </div>

        <div className="space-y-2">
          <Label htmlFor="period_end">Period ends (optional)</Label>
          <Input
            id="period_end"
            name="period_end"
            type="date"
            defaultValue={values.period_end}
            className="h-11 sm:h-9"
            aria-invalid={errors.period_end ? true : undefined}
            aria-describedby={describedBy("period_end", !!errors.period_end, "period-hint")}
          />
          <FieldError id="period_end" message={errors.period_end} />
        </div>
        <p id="period-hint" className="text-xs text-muted-foreground sm:col-span-2">
          A member can have only one open or paid invoice per period start. Void or waive the old one first.
        </p>
      </div>

      <Button type="submit" className="h-11 w-full sm:h-9 sm:w-auto" disabled={pending || members.length === 0}>
        <FilePlus2 aria-hidden="true" />
        {pending ? "Issuing…" : "Issue invoice"}
      </Button>
      {members.length === 0 && (
        <p className="text-sm text-muted-foreground">There are no members to invoice yet.</p>
      )}
    </form>
  );
}
