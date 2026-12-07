"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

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

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
