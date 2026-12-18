import { APP_NAME } from "@/config/app";
import { cn } from "@/lib/utils";

/**
 * ThinkBIT Labs brand (UI.md "Brand"). The product mark is a blue tile (--mark) with the three
 * Labs dots on its left (white, green, violet) and the product's own glyph: a member card.
 * Decorative: always next to the product name, so it is hidden from screen readers.
 */
export function ProductMark({ className, onMark = false }: { className?: string; onMark?: boolean }) {
  // On the blue panel itself (sign-in) the tile turns white and the glyph and first dot blue.
  const tile = onMark ? "var(--mark-foreground)" : "var(--mark)";
  const glyph = onMark ? "var(--mark)" : "var(--mark-foreground)";
  return (
    <svg viewBox="0 0 40 40" aria-hidden="true" focusable="false" className={cn("size-9 shrink-0", className)}>
      <rect width="40" height="40" rx="9" fill={tile} />
      <circle cx="9" cy="13" r="2.2" fill={glyph} />
      <circle cx="9" cy="20" r="2.2" fill={onMark ? "var(--money)" : "var(--mark-dot-2)"} />
      <circle cx="9" cy="27" r="2.2" fill={onMark ? "var(--people)" : "var(--mark-dot-3)"} />
      <rect x="15" y="11" width="18" height="18" rx="3" fill="none" stroke={glyph} strokeWidth="2.4" />
      <path d="M19 17h10M19 22h6" stroke={glyph} strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

/** The product name over "by ThinkBIT Labs", beside the mark. Used in every header. */
export function Wordmark({
  className,
  tone = "default",
}: {
  className?: string;
  /** "mark" for the blue sign-in panel. */
  tone?: "default" | "mark";
}) {
  return (
    <span className={cn("flex items-center gap-2.5", className)}>
      <ProductMark onMark={tone === "mark"} />
      <span className="flex flex-col leading-none">
        <span className="text-base font-bold tracking-tight">{APP_NAME}</span>
        <span
          className={cn(
            "pt-1 text-xs font-semibold",
            tone === "mark" ? "text-mark-foreground/85" : "text-muted-foreground",
          )}
        >
          by ThinkBIT Labs
        </span>
      </span>
    </span>
  );
}

/** The ThinkBIT Labs stripe along the top of every screen: mostly blue, then green, then violet. */
export function BrandStripe({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn("h-[5px] w-full shrink-0 bg-brand-stripe", className)} />;
}
