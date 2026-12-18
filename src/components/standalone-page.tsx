import type { ReactNode } from "react";

import { BrandArt } from "@/components/brand/brand-art";
import { BrandStripe, Wordmark } from "@/components/brand/brand";
import { ThemeToggle } from "@/components/theme-toggle";
import { APP_TAGLINE } from "@/config/app";
import { cn } from "@/lib/utils";

/**
 * Page outside the app shell (UI.md "Page layout"): sign-in, two-step verification, 403 and 404.
 * From `lg` up the screen is split: the product's brand panel on the left (--mark, the wordmark,
 * what the product does and its picture), the form or message on the right. On phones the panel
 * shrinks to a brand bar above the content. One <main>; the theme switch stays in the corner.
 */
export function StandalonePage({
  children,
  width = "sm",
  className,
}: {
  children: ReactNode;
  width?: "sm" | "md" | "lg";
  className?: string;
}) {
  return (
    <div className="relative grid min-h-dvh grid-rows-[auto_1fr] bg-background lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:grid-rows-1">
      <BrandStripe className="absolute inset-x-0 top-0 z-10" />
      <div className="absolute top-3 right-3 z-10 rounded-md bg-card">
        <ThemeToggle />
      </div>
      <aside className="relative flex flex-col gap-8 overflow-hidden bg-mark px-6 py-6 pr-16 text-mark-foreground lg:min-h-dvh lg:justify-between lg:px-12 lg:py-12">
        <Wordmark tone="mark" />
        <div className="hidden space-y-8 lg:block">
          <BrandArt className="w-full max-w-md" />
          <p className="max-w-md text-2xl leading-snug font-bold tracking-tight">{APP_TAGLINE}</p>
        </div>
        <p className="hidden text-sm text-mark-foreground/80 lg:block">A ThinkBIT Labs product</p>
      </aside>
      <main
        id="main-content"
        className={cn("flex items-center justify-center p-4 py-10 lg:p-10", className)}
      >
        <div className={cn("w-full", { sm: "max-w-sm", md: "max-w-md", lg: "max-w-lg" }[width])}>{children}</div>
      </main>
    </div>
  );
}
