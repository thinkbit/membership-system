"use client";

import { useEffect, useRef } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";

import { moveLevel } from "@/app/(app)/o/[slug]/levels/actions";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type MoveLevelButtonsProps = {
  slug: string;
  levelId: string;
  levelName: string;
  isFirst: boolean;
  isLast: boolean;
  /** Set on the level that was just moved, so keyboard users keep their place after the page reloads. */
  focusDirection?: "up" | "down";
  className?: string;
};

/**
 * Labelled "Move <level> up" / "Move <level> down" buttons: the keyboard (and screen reader) way to
 * reorder levels. After a move, focus returns to the moved level's button in the same direction, or
 * to the other one when it can go no further (a disabled button cannot hold focus).
 */
export function MoveLevelButtons({
  slug,
  levelId,
  levelName,
  isFirst,
  isLast,
  focusDirection,
  className,
}: MoveLevelButtonsProps) {
  const upRef = useRef<HTMLButtonElement>(null);
  const downRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!focusDirection) return;
    const preferred = focusDirection === "up" ? upRef.current : downRef.current;
    const other = focusDirection === "up" ? downRef.current : upRef.current;
    const target = preferred && !preferred.disabled ? preferred : other;
    // The list renders cards on phones and a table on wider screens: focus only the visible copy.
    if (target && !target.disabled && target.offsetParent !== null) target.focus();
  }, [focusDirection]);

  return (
    <div className={cn("flex items-center gap-1", className)}>
      <form action={moveLevel.bind(null, slug, levelId, "up")}>
        <Button
          ref={upRef}
          type="submit"
          variant="outline"
          size="icon"
          className="size-11 md:size-9"
          disabled={isFirst}
          aria-label={`Move ${levelName} up`}
          title={`Move ${levelName} up`}
        >
          <ArrowUp aria-hidden="true" />
        </Button>
      </form>
      <form action={moveLevel.bind(null, slug, levelId, "down")}>
        <Button
          ref={downRef}
          type="submit"
          variant="outline"
          size="icon"
          className="size-11 md:size-9"
          disabled={isLast}
          aria-label={`Move ${levelName} down`}
          title={`Move ${levelName} down`}
        >
          <ArrowDown aria-hidden="true" />
        </Button>
      </form>
    </div>
  );
}
