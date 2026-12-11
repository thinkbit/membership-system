import type { ReactNode } from "react";

import { ThemeToggle } from "@/components/theme-toggle";
import { cn } from "@/lib/utils";

/**
 * Centered page outside the app shell (UI.md "Page layout"): sign-in, two-step verification,
 * 403 and 404. One <main>, the theme switch in the corner, content centered on a muted backdrop.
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
    <div className="relative min-h-dvh bg-muted/40">
      <div className="absolute top-3 right-3">
        <ThemeToggle />
      </div>
      <main
        id="main-content"
        className={cn("flex min-h-dvh items-center justify-center p-4", className)}
      >
        <div className={cn("w-full", { sm: "max-w-sm", md: "max-w-md", lg: "max-w-lg" }[width])}>{children}</div>
      </main>
    </div>
  );
}
