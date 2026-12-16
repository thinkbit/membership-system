import Link from "next/link";
import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

/**
 * Link classes (UI.md "Buttons and links"). "primary" is for links that stand alone (a name in a
 * table, "View report"); "inline" is for links inside a sentence (always underlined, so they are
 * not told apart by colour only, WCAG 1.4.1).
 */
export const LINK_CLASSES = {
  primary:
    "rounded-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50",
  inline:
    "rounded-sm font-medium text-foreground underline underline-offset-4 outline-none hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50",
} as const;

export function linkClass(tone: keyof typeof LINK_CLASSES = "primary", className?: string) {
  return cn(LINK_CLASSES[tone], className);
}

/** A text link to another page of the app. Use <Button asChild> for links that look like buttons. */
export function TextLink({
  tone = "primary",
  className,
  ...props
}: ComponentProps<typeof Link> & { tone?: keyof typeof LINK_CLASSES }) {
  return <Link className={linkClass(tone, className)} {...props} />;
}
