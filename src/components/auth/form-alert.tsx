import type { ReactNode } from "react";
import { CircleAlert, CircleCheck } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * Error or success note above a sign-in or 2FA form (MEM-02-4). Errors use role="alert" so a
 * screen reader reads them out right away; success notes use role="status".
 * The text uses the normal foreground color (red text on the light red box failed the 4.5:1
 * contrast check in axe); the red border and icon mark it as an error.
 */
export function FormAlert({
  id,
  tone = "error",
  className,
  children,
}: {
  id?: string;
  tone?: "error" | "info";
  className?: string;
  children: ReactNode;
}) {
  const Icon = tone === "error" ? CircleAlert : CircleCheck;
  return (
    <div
      id={id}
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "flex gap-2 rounded-md border px-3 py-2 text-sm text-foreground [overflow-wrap:anywhere]",
        tone === "error" ? "border-destructive/60 bg-destructive/10" : "bg-accent text-accent-foreground",
        className,
      )}
    >
      <Icon aria-hidden="true" className={cn("mt-0.5 size-4 shrink-0", tone === "error" && "text-destructive")} />
      <p>{children}</p>
    </div>
  );
}
