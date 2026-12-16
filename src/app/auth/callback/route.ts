import { NextResponse, type NextRequest } from "next/server";

import { claimMemberships } from "@/lib/auth/claim";
import { isAllowedEmailDomain } from "@/lib/auth/email-domain";
import { getAllowedEmailDomain } from "@/lib/env";
import { safeNextPath } from "@/lib/routes";
import { createClient } from "@/lib/supabase/server";

/**
 * OAuth redirect target. Exchanges the code for a session and enforces the
 * email domain SERVER-SIDE (Google's `hd` hint alone is not a security control).
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const code = searchParams.get("code");
  const next = safeNextPath(searchParams.get("next"));
  const toLogin = (error: string) =>
    NextResponse.redirect(new URL(`/login?error=${error}`, request.url));

  if (!code) return toLogin("auth");

  const supabase = await createClient();
  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  if (error || !data.user) return toLogin("auth");

  if (!isAllowedEmailDomain(data.user.email, getAllowedEmailDomain())) {
    await supabase.auth.signOut();
    return toLogin("domain");
  }

  await claimMemberships(supabase);

  return NextResponse.redirect(new URL(next, request.url));
}
