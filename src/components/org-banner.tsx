import { readableTextColor } from "@/lib/domain/organization-settings";
import { cn } from "@/lib/utils";

type OrgBannerProps = {
  name: string;
  logoUrl: string | null;
  /** Validated #RRGGBB brand colour, or null for the product colour. */
  color: string | null;
  as?: "h1" | "p";
  className?: string;
  children?: React.ReactNode;
};

/**
 * The org's branded banner: logo (or initial), name and the brand colour as background.
 * Used as the org header in the app and on the public landing page. The colour comes from the
 * database (a validated 6-digit hex value), so it is applied inline; without one the product
 * brand tokens are used.
 */
export function OrgBanner({ name, logoUrl, color, as: Heading = "p", className, children }: OrgBannerProps) {
  return (
    <div
      className={cn("flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 sm:gap-4 sm:px-6 sm:py-4", !color && "bg-brand text-brand-foreground", className)}
      style={color ? { backgroundColor: color, color: readableTextColor(color) } : undefined}
      data-testid="org-banner"
    >
      {logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- logos are small, user-uploaded files served from Supabase Storage
        <img
          src={logoUrl}
          alt={`${name} logo`}
          width={48}
          height={48}
          className="size-12 shrink-0 rounded-lg bg-paper object-contain p-0.5"
        />
      ) : (
        <span
          aria-hidden="true"
          className="flex size-12 shrink-0 items-center justify-center rounded-lg bg-current/20 text-xl font-bold"
        >
          {name.trim().charAt(0).toUpperCase()}
        </span>
      )}
      <Heading className="min-w-0 flex-1 text-xl font-semibold tracking-tight break-words sm:text-2xl">{name}</Heading>
      {children}
    </div>
  );
}
