"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { claimMemberships } from "@/lib/auth/claim";
import { isAllowedEmailDomain } from "@/lib/auth/email-domain";
import { sendCodeSchema, verifyCodeSchema } from "@/lib/auth/login-input";
import { getAllowedEmailDomain, getSiteUrl } from "@/lib/env";
import { safeNextPath } from "@/lib/routes";
import { createClient } from "@/lib/supabase/server";

/** Starts Google OAuth. The `hd` param only pre-filters Google's account picker; the callback enforces the domain. */
export async function signInWithGoogle(formData: FormData) {
  const next = safeNextPath(formData.get("next")?.toString());
  const headerList = await headers();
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
 */
export async function sendEmailCode(formData: FormData) {
  const next = safeNextPath(formData.get("next")?.toString());
  const parsed = sendCodeSchema.safeParse({ email: formData.get("email")?.toString() ?? "" });
  if (!parsed.success) redirect(loginUrl({ error: "email", next }));
  if (!isAllowedEmailDomain(parsed.data.email, getAllowedEmailDomain())) {
    redirect(loginUrl({ error: "domain", next }));
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({
    email: parsed.data.email,
    options: { shouldCreateUser: true },
  });

  if (error) redirect(loginUrl({ error: error.status === 429 ? "rate" : "send", next }));
  redirect(loginUrl({ step: "code", email: parsed.data.email, next }));
}

/** Step 2 of email sign-in: verify the code and start the session. */
export async function verifyEmailCode(formData: FormData) {
  const next = safeNextPath(formData.get("next")?.toString());
  const rawEmail = formData.get("email")?.toString() ?? "";
  const parsed = verifyCodeSchema.safeParse({ email: rawEmail, code: formData.get("code")?.toString() ?? "" });
  if (!parsed.success) redirect(loginUrl({ step: "code", email: rawEmail, error: "code", next }));
  if (!isAllowedEmailDomain(parsed.data.email, getAllowedEmailDomain())) {
    redirect(loginUrl({ error: "domain", next }));
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({
    email: parsed.data.email,
    token: parsed.data.code,
    type: "email",
  });

  if (error) redirect(loginUrl({ step: "code", email: parsed.data.email, error: "code", next }));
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
