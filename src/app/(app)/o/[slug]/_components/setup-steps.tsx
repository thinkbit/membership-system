import { Check } from "lucide-react";

import { SETUP_STEPS } from "@/lib/domain/organization-settings";
import { cn } from "@/lib/utils";

/** "Step 2 of 4" progress list for the setup wizard. */
export function SetupSteps({ current }: { current: 1 | 2 | 3 | 4 }) {
  return (
    <nav aria-label="Setup progress">
      <p className="mb-2 text-sm font-medium text-muted-foreground">
        Step {current} of {SETUP_STEPS.length}
      </p>
      <ol className="grid grid-cols-4 gap-2">
        {SETUP_STEPS.map(({ step, title }) => {
          const done = step < current;
          const active = step === current;
          return (
            <li key={step} aria-current={active ? "step" : undefined} className="space-y-1.5">
              <div className={cn("h-1.5 rounded-full", done || active ? "bg-primary" : "bg-muted")} />
              <p className={cn("flex items-center gap-1 text-xs sm:text-sm", active ? "font-semibold" : "text-muted-foreground")}>
                {done && <Check aria-hidden="true" className="size-3.5 shrink-0" />}
                <span className="truncate">{title}</span>
                {done && <span className="sr-only"> (done)</span>}
              </p>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
