/**
 * Messages for /login (MEM-02-4). Every error says what happened and what to do next.
 * The `error` query parameter only picks one of these keys; unknown keys fall back to `auth`,
 * so a crafted URL can never put its own text on the page.
 */

export type SignInErrorKey =
  | "domain"
  | "email"
  | "send"
  | "rate"
  | "too_many"
  | "code"
  | "code_format"
  | "auth"
  | "signout_all";

const ERRORS: Record<SignInErrorKey, (domain: string) => string> = {
  domain: (domain) =>
    domain
      ? `That email can't sign in here. Use your @${domain} email address.`
      : "Sign-in is not set up yet. Ask the platform team to set ALLOWED_EMAIL_DOMAIN.",
  email: () => "Enter your email address in the format name@example.com.",
  send: () => "We could not send a code. Check the email address, then select 'Email me a sign-in code' again.",
  rate: () => "Too many attempts. Wait a minute, then try again.",
  // MEM-SEC: our own limit, 10 attempts per network per minute (same text as RATE_LIMITED_MESSAGE).
  too_many: () => "Too many attempts from your network. Wait a minute, then try again.",
  code: () => "That code is wrong or has expired. Check the newest email, or send a new code.",
  code_format: () => "Enter the 6-digit code from the email. Use numbers only.",
  auth: () => "Sign-in was cancelled or did not finish. Try again, or sign in with an email code.",
  signout_all: () =>
    "You are signed out here, but we could not end your other sessions. Sign in, then choose 'Sign out on all devices' again.",
};

/** The error text for `key`, or null when there is no error. */
export function signInErrorMessage(key: string | null | undefined, domain: string): string | null {
  if (!key) return null;
  const message = Object.hasOwn(ERRORS, key) ? ERRORS[key as SignInErrorKey] : ERRORS.auth;
  return message(domain);
}

/** Errors that belong to the code step: the page keeps showing the code field for them. */
export function isCodeStepError(key: string | null | undefined): boolean {
  return key === "code" || key === "code_format" || key === "rate" || key === "too_many";
}

/** Success notes shown in a status region (never together with an error). */
export function signInInfoMessage(params: { signedOut?: unknown; resent?: unknown }): string | null {
  if (params.signedOut === "all") return "You are signed out on all your devices.";
  if (params.resent === "1") return "We sent a new code. Use the code in the newest email.";
  return null;
}
