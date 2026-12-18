import { cn } from "@/lib/utils";

/**
 * A friendly drawn avatar (UI.md "Brand": avatars), used when a person has no photo. The drawing
 * is picked from the seed, so the same person always gets the same face, hair, shirt and
 * background. Seed it with `avatarKey(...)`: a stable unique id (member id or user id) first, so
 * two people with the same name still look different. Colours come from the --av-* tokens in globals.css.
 *
 * Decorative by default (the name is always written next to it). Pass `label` when the avatar
 * stands alone, so screen readers get the person's name.
 */
export function IllustratedAvatar({ seed, label, className }: { seed: string; label?: string; className?: string }) {
  const n = avatarSeed(seed);
  const skin = `var(--av-skin-${(n % 6) + 1})`;
  const hair = `var(--av-hair-${((n * 7) % 6) + 1})`;
  const shirt = `var(--av-shirt-${((n * 5) % 6) + 1})`;
  const bg = `var(--av-bg-${((n * 3) % 4) + 1})`;
  const longHair = n % 3 === 1;
  const fringe =
    n % 3 === 2
      ? "M21 26c1-7 5.5-11 11-11s10 4 11 11c-2-2-5-3-7-3-3 0-5 2-8 2-3 0-5-1-7 1z"
      : "M20.5 28c.5-8 5.5-13 11.5-13s11 5 11.5 13c-3-4-7-6.5-11.5-6.5S23.5 24 20.5 28z";
  const glasses = n % 4 === 3;

  return (
    <svg
      viewBox="0 0 64 64"
      focusable="false"
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
      className={cn("size-8 shrink-0 overflow-hidden rounded-full", className)}
    >
      <rect width="64" height="64" fill={bg} />
      {longHair && (
        <path d="M19 30c0-10 5-17 13-17s13 7 13 17v13c-3-1-5-6-5-9-2 2-5 3-8 3s-6-1-8-3c0 3-2 8-5 9z" fill={hair} />
      )}
      <path d="M9 66c1-13 11-20 23-20s22 7 23 20z" fill={shirt} />
      <rect x="28" y="38" width="8" height="9" rx="3" fill={skin} />
      <circle cx="32" cy="30" r="11.5" fill={skin} />
      <path d={fringe} fill={hair} />
      {glasses && (
        <g fill="none" stroke="var(--av-line)" strokeWidth="1.4">
          <circle cx="27.5" cy="30" r="3.2" />
          <circle cx="36.5" cy="30" r="3.2" />
          <path d="M30.7 30h2.6" />
        </g>
      )}
    </svg>
  );
}

/** The seed for a person: their id, else their email, else their name. */
export function avatarKey(person: { id?: string | null; email?: string | null; name?: string | null }): string {
  return person.id || person.email || person.name || "?";
}

/** Stable small number from a string (same formula as the design board). */
export function avatarSeed(seed: string): number {
  let total = 0;
  for (let i = 0; i < seed.length; i++) total += seed.charCodeAt(i) * (i + 1);
  return total % 97;
}
