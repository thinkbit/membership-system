/**
 * Helpers for the one-time code fields (email sign-in code and authenticator code), MEM-02-4.
 * Pure functions so the paste and display rules are unit-tested.
 */

/** Characters people paste around a code ("123 456", "123-456", "123.456"). The server strips them too. */
export const CODE_SEPARATORS = /[\s\-.]+/g;

/**
 * Keeps only the digits of what was typed or pasted, cut to `maxLength`.
 * Pasting "Your code: 123 456" gives "123456".
 */
export function normalizeCodeInput(raw: string, maxLength: number): string {
  return raw.replace(/\D+/g, "").slice(0, Math.max(0, maxLength));
}

/** Shows an authenticator setup key in groups of 4 so it is easier to read and type. */
export function formatSetupKey(secret: string): string {
  return secret.replace(/\s+/g, "").replace(/(.{4})(?=.)/g, "$1 ");
}
