import { Construction } from "lucide-react";

import { EmptyState } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { findNavItem, PUBLIC_PAGES } from "@/config/navigation";

type PlaceholderPageProps = {
  /** Route of this page; looked up in src/config/navigation.ts. */
  path: string;
};

/** Temporary page body: tells contributors which backlog task builds this screen. */
export function PlaceholderPage({ path }: PlaceholderPageProps) {
  const item = findNavItem(path) ?? PUBLIC_PAGES[path];
  if (!item) throw new Error(`No navigation entry for ${path}`);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">{item.title}</h1>
      <EmptyState
        icon={Construction}
        title={`Coming in ${item.taskKey}`}
        description={item.description}
      >
        {item.related && item.related.length > 0 && (
          <p className="mt-4 flex flex-wrap items-center justify-center gap-1.5 text-xs text-muted-foreground">
            Related:
            {item.related.map((key) => (
              <Badge key={key} variant="outline">
                {key}
              </Badge>
            ))}
          </p>
        )}
      </EmptyState>
    </div>
  );
}
