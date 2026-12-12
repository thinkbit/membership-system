import { Ban, CircleCheck, CircleDashed, CircleX, Clock, HandCoins } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { INVOICE_STATUS_LABELS, PAYMENT_STATUS_LABELS, type InvoiceStatus, type PaymentStatus } from "@/lib/domain/invoices";

/*
 * Status badges for Dues & payments (MEM-06-4). One component per kind so every screen uses the
 * same plain words (PAYMENT_STATUS_LABELS / INVOICE_STATUS_LABELS), colours and icons. The icon
 * is decorative: the word carries the meaning, so colour is never the only cue.
 */

const PAYMENT_BADGES = {
  pending: { variant: "secondary", Icon: Clock },
  confirmed: { variant: "secondary", Icon: CircleCheck },
  rejected: { variant: "outline", Icon: CircleX },
} as const;

export function PaymentStatusBadge({ status }: { status: PaymentStatus }) {
  const { variant, Icon } = PAYMENT_BADGES[status];
  return (
    <Badge variant={variant}>
      <Icon aria-hidden="true" />
      {PAYMENT_STATUS_LABELS[status]}
    </Badge>
  );
}

const INVOICE_BADGES = {
  open: { variant: "default", Icon: CircleDashed },
  paid: { variant: "secondary", Icon: CircleCheck },
  waived: { variant: "outline", Icon: HandCoins },
  void: { variant: "outline", Icon: Ban },
} as const;

export function InvoiceStatusBadge({ status }: { status: InvoiceStatus }) {
  const { variant, Icon } = INVOICE_BADGES[status];
  return (
    <Badge variant={variant}>
      <Icon aria-hidden="true" />
      {INVOICE_STATUS_LABELS[status]}
    </Badge>
  );
}
