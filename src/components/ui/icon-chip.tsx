import type { LucideIcon } from "lucide-react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

/**
 * A small tinted square holding an icon (UI.md "Brand": icons). The tone says what kind of thing
 * it is: brand (renewals, general), money (payments, dues), people (members, events), quiet
 * (neutral) and danger (overdue, problems). Decorative: the text beside it carries the meaning.
 */
const iconChipVariants = cva("inline-flex shrink-0 items-center justify-center rounded-lg", {
  variants: {
    tone: {
      brand: "bg-brand-tint text-brand-ink",
      money: "bg-money-tint text-money-ink",
      people: "bg-people-tint text-people-ink",
      quiet: "bg-quiet-tint text-quiet-ink",
      danger: "bg-danger-tint text-danger-ink",
    },
    size: {
      sm: "size-7 [&_svg]:size-3.5",
      md: "size-9 [&_svg]:size-[18px]",
      lg: "size-11 [&_svg]:size-5",
    },
  },
  defaultVariants: { tone: "brand", size: "md" },
});

export type IconChipTone = NonNullable<VariantProps<typeof iconChipVariants>["tone"]>;

export function IconChip({
  icon: Icon,
  tone,
  size,
  className,
}: { icon: LucideIcon; className?: string } & VariantProps<typeof iconChipVariants>) {
  return (
    <span aria-hidden="true" className={cn(iconChipVariants({ tone, size }), className)}>
      <Icon />
    </span>
  );
}
