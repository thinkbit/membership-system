/**
 * Email-domain allow-list check, enforced server-side in /auth/callback and getCurrentUser().
 * The Google `hd` parameter on the login button is only a hint and can be bypassed.
 */

export function getEmailDomain(email: string | null | undefined): string | null {
  if (!email) return null;
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.lastIndexOf("@");
  if (at <= 0 || at === trimmed.length - 1) return null;
  return trimmed.slice(at + 1);
}

/** Parses "example.com" or "example.com, example.org" into a clean list. */
export function parseAllowedDomains(allowed: string | null | undefined): string[] {
  return (allowed ?? "")
    .split(",")
    .map((d) => d.trim().toLowerCase().replace(/^@/, ""))
    .filter(Boolean);
}

/**
 * True only when the email's domain exactly matches an allowed domain.
 * Fails closed: no configured domain means nobody is allowed. Subdomains do not match.
 */
export function isAllowedEmailDomain(
  email: string | null | undefined,
  allowed: string | null | undefined,
): boolean {
  const domain = getEmailDomain(email);
  if (!domain) return false;
  return parseAllowedDomains(allowed).includes(domain);
}
