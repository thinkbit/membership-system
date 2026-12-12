import type { ReactNode, Ref } from "react";
import { CircleAlert, CircleCheck, Info, TriangleAlert, type LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";

export type NoticeTone = "error" | "success" | "info" | "warning";

const TONES: Record<NoticeTone, { icon: LucideIcon; box: string; iconClass: string }> = {
  error: { icon: CircleAlert, box: "border-destructive/60 bg-destructive/10", iconClass: "text-destructive" },
  success: { icon: CircleCheck, box: "border-success/60 bg-success/10", iconClass: "text-success" },
  info: { icon: Info, box: "border-primary/40 bg-accent", iconClass: "text-primary" },
  warning: { icon: TriangleAlert, box: "border-warning/70 bg-warning/10", iconClass: "text-warning" },
};

type NoticeProps = {
  tone?: NoticeTone;
  /** Optional bold first line. */
  title?: ReactNode;
  children?: ReactNode;
  /** A button or link shown after the text (e.g. "Try again"). */
  action?: ReactNode;
  id?: string;
  className?: string;
  /** Errors default to role="alert" (read out at once), the others to role="status". */
  role?: "alert" | "status" | "none";
  /** Lets a form move focus to a "saved" notice after submit. */
  ref?: Ref<HTMLDivElement>;
  tabIndex?: number;
};

/**
 * The one message box of the app (UI.md "Messages"): saved/sent confirmations, form-level errors,
 * load errors inside a page and warnings. The text uses the normal foreground colour so it passes
 * WCAG AA contrast in light and dark mode; the tinted border and the icon carry the tone.
 */
export function Notice({ tone = "info", title, children, action, id, className, role, ref, tabIndex }: NoticeProps) {
  const { icon: Icon, box, iconClass } = TONES[tone];
  const resolvedRole = role ?? (tone === "error" ? "alert" : "status");
  return (
    <div
      ref={ref}
      id={id}
      tabIndex={tabIndex}
      role={resolvedRole === "none" ? undefined : resolvedRole}
      data-slot="notice"
      data-tone={tone}
      className={cn(
        "flex flex-col items-start gap-3 rounded-md border px-3 py-2 text-sm text-foreground outline-none [overflow-wrap:anywhere] focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:flex-row sm:items-center",
        box,
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-2">
        <Icon aria-hidden="true" className={cn("mt-0.5 size-4 shrink-0", iconClass)} />
        <div className="min-w-0 flex-1 space-y-1">
          {title && <p className="font-medium">{title}</p>}
          {children && <div className={cn(title && "text-muted-foreground")}>{children}</div>}
        </div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
