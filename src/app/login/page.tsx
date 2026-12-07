import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { signInWithGoogle } from "@/app/auth/actions";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { APP_NAME } from "@/config/app";
import { getCurrentUser } from "@/lib/auth/session";
import { getAllowedEmailDomain } from "@/lib/env";
import { safeNextPath } from "@/lib/routes";

export const metadata: Metadata = { title: "Sign in" };

const ERRORS: Record<string, (domain: string) => string> = {
  domain: (domain) =>
    domain
      ? `Please sign in with your @${domain} Google account.`
      : "Sign-in is not configured yet (ALLOWED_EMAIL_DOMAIN is empty).",
  auth: () => "Sign-in failed or was cancelled. Please try again.",
};

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const params = await searchParams;
  const next = safeNextPath(typeof params.next === "string" ? params.next : null);
  const errorKey = typeof params.error === "string" ? params.error : null;

  if (await getCurrentUser()) redirect(next);

  const domain = getAllowedEmailDomain();
  const errorMessage = errorKey ? (ERRORS[errorKey] ?? ERRORS.auth)(domain) : null;

  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/40 p-4">
      <Card className="w-full max-w-sm">
        <CardHeader className="text-center">
          <div
            aria-hidden="true"
            className="mx-auto mb-2 flex size-12 items-center justify-center rounded-xl bg-brand text-lg font-bold text-brand-foreground"
          >
            {APP_NAME.charAt(0)}
          </div>
          <CardTitle className="text-xl">
            <h1>{APP_NAME}</h1>
          </CardTitle>
          <CardDescription>
            {domain ? `Sign in with your @${domain} Google account.` : "Sign in to continue."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {errorMessage && (
            <p
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              {errorMessage}
            </p>
          )}
          <form action={signInWithGoogle}>
            <input type="hidden" name="next" value={next} />
            <Button type="submit" className="w-full" size="lg">
              <GoogleIcon />
              Continue with Google
            </Button>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}

function GoogleIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4">
      <path
        fill="currentColor"
        d="M21.35 11.1H12v2.98h5.35c-.23 1.5-1.68 4.4-5.35 4.4-3.22 0-5.85-2.67-5.85-5.96S8.78 6.56 12 6.56c1.83 0 3.06.78 3.76 1.45l2.56-2.47C16.68 4 14.55 3 12 3 7.03 3 3 7.03 3 12s4.03 9 9 9c5.2 0 8.64-3.65 8.64-8.8 0-.59-.06-1.04-.14-1.48z"
      />
    </svg>
  );
}
