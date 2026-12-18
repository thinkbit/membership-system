"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { claimMemberships } from "@/lib/auth/claim";
import { isAllowedEmailDomain } from "@/lib/auth/email-domain";
import { sendCodeSchema, verifyCodeSchema } from "@/lib/auth/login-input";
import { getAllowedEmailDomain, getSiteUrl } from "@/lib/env";
import { checkRateLimit } from "@/lib/rate-limit";
import { safeNextPath } from "@/lib/routes";
import { createClient } from "@/lib/supabase/server";

/** Starts Google OAuth. The `hd` param only pre-filters Google's account picker; the callback enforces the domain. */
export async function signInWithGoogle(formData: FormData) {
  const next = safeNextPath(formData.get("next")?.toString());
  const headerList = await headers();
  // MEM-SEC: 10 attempts per network per minute.
  if (!(await checkRateLimit("sign_in_google", headerList))) redirect(loginUrl({ error: "too_many", next }));
  const origin = headerList.get("origin") ?? undefined;
  const siteUrl = getSiteUrl(origin);
  const domain = getAllowedEmailDomain();

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: `${siteUrl}/auth/callback?next=${encodeURIComponent(next)}`,
      queryParams: domain ? { hd: domain, prompt: "select_account" } : { prompt: "select_account" },
    },
  });

  if (error || !data.url) redirect("/login?error=auth");
  redirect(data.url);
}

function loginUrl(params: Record<string, string>): string {
  return `/login?${new URLSearchParams(params).toString()}`;
}

/**
 * Step 1 of email sign-in: Supabase Auth emails a one-time code. Only company addresses
 * (ALLOWED_EMAIL_DOMAIN) get one; getCurrentUser() enforces the same rule on every request.
 * Locally, the code lands in the Supabase mail catcher (Mailpit), not a real inbox.
 * The code step's "Send a new code" button posts here with `resend=1`: the user then stays on
 * the code step, with a "We sent a new code" note or the error.
 */
export async function sendEmailCode(formData: FormData) {
  const next = safeNextPath(formData.get("next")?.toString());
  const resend = formData.get("resend") === "1";
  const parsed = sendCodeSchema.safeParse({ email: formData.get("email")?.toString() ?? "" });
  if (!parsed.success) redirect(loginUrl({ error: "email", next }));
  if (!isAllowedEmailDomain(parsed.data.email, getAllowedEmailDomain())) {
    redirect(loginUrl({ error: "domain", next }));
  }
  const email = parsed.data.email;

  // MEM-SEC: 10 code requests per network per minute, checked before Supabase sends anything.
  if (!(await checkRateLimit("sign_in_code", await headers()))) {
    redirect(loginUrl(resend ? { step: "code", email, error: "too_many", next } : { error: "too_many", next }));
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: true },
  });

  if (error) {
    const errorKey = error.status === 429 ? "rate" : "send";
    redirect(loginUrl(resend && errorKey === "rate" ? { step: "code", email, error: errorKey, next } : { error: errorKey, next }));
  }
  redirect(loginUrl(resend ? { step: "code", email, resent: "1", next } : { step: "code", email, next }));
}

/** Step 2 of email sign-in: verify the code and start the session. */
export async function verifyEmailCode(formData: FormData) {
  const next = safeNextPath(formData.get("next")?.toString());
  const rawEmail = formData.get("email")?.toString() ?? "";
  const parsed = verifyCodeSchema.safeParse({ email: rawEmail, code: formData.get("code")?.toString() ?? "" });
  if (!parsed.success) redirect(loginUrl({ step: "code", email: rawEmail, error: "code_format", next }));
  if (!isAllowedEmailDomain(parsed.data.email, getAllowedEmailDomain())) {
    redirect(loginUrl({ error: "domain", next }));
  }

  // MEM-SEC: 10 code checks per network per minute (stops guessing codes across many emails).
  if (!(await checkRateLimit("sign_in_verify", await headers()))) {
    redirect(loginUrl({ step: "code", email: parsed.data.email, error: "too_many", next }));
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({
    email: parsed.data.email,
    token: parsed.data.code,
    type: "email",
  });

  if (error) {
    // Supabase answers "expired or invalid" for both, so the message covers both and offers a new code.
    const errorKey = error.status === 429 ? "rate" : "code";
    redirect(loginUrl({ step: "code", email: parsed.data.email, error: errorKey, next }));
  }
  await claimMemberships(supabase);
  redirect(next);
}

/** Ends this browser's session only. */
export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut({ scope: "local" });
  redirect("/login");
}

/**
 * "Sign out on all devices": revokes every session of this user on the Auth server. Other
 * browsers are signed out on their next page load, because requireUser() validates the session
 * with the Auth server (getUser), and their refresh tokens no longer work.
 */
export async function signOutEverywhere() {
  const supabase = await createClient();
  const { error } = await supabase.auth.signOut({ scope: "global" });
  if (error) {
    // Still end this browser's session, but tell the user the other devices may be signed in.
    await supabase.auth.signOut({ scope: "local" });
    redirect("/login?error=signout_all");
  }
  redirect("/login?signed_out=all");
}
