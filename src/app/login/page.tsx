import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { sendEmailCode, signInWithGoogle, verifyEmailCode } from "@/app/auth/actions";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { APP_NAME } from "@/config/app";
import { emailSchema } from "@/lib/auth/login-input";
import { getCurrentUser } from "@/lib/auth/session";
import { getAllowedEmailDomain } from "@/lib/env";
import { safeNextPath } from "@/lib/routes";

export const metadata: Metadata = { title: "Sign in" };

const ERRORS: Record<string, (domain: string) => string> = {
  domain: (domain) =>
    domain
      ? `Please use your @${domain} email address.`
      : "Sign-in is not configured yet (ALLOWED_EMAIL_DOMAIN is empty).",
  email: () => "Enter a valid email address.",
  send: () => "We could not send a code. Please try again.",
  rate: () => "Too many attempts. Wait a minute, then try again.",
  code: () => "That code is wrong or has expired. Check the latest email or request a new code.",
  auth: () => "Sign-in failed or was cancelled. Please try again.",
  signout_all: () =>
    "You are signed out here, but we could not reach the sign-in server to end your other sessions. Sign in, then try 'Sign out on all devices' again.",
};

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const params = await searchParams;
  const next = safeNextPath(typeof params.next === "string" ? params.next : null);
  const errorKey = typeof params.error === "string" ? params.error : null;
  const parsedEmail = emailSchema.safeParse(typeof params.email === "string" ? params.email : "");
  const email = parsedEmail.success ? parsedEmail.data : null;
  const codeStep = params.step === "code" && email !== null;

  if (await getCurrentUser()) redirect(next);

  const domain = getAllowedEmailDomain();
  const errorMessage = errorKey ? (ERRORS[errorKey] ?? ERRORS.auth)(domain) : null;
  const infoMessage =
    !errorMessage && params.signed_out === "all" ? "You are signed out on all your devices." : null;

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
            {codeStep
              ? `We sent a sign-in code to ${email}.`
              : domain
                ? `Sign in with your @${domain} email.`
                : "Sign in to continue."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {infoMessage && (
            <p role="status" className="rounded-md border bg-accent px-3 py-2 text-sm text-accent-foreground">
              {infoMessage}
            </p>
          )}
          {errorMessage && (
            <p
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              {errorMessage}
            </p>
          )}
          {codeStep ? (
            <>
              <form action={verifyEmailCode} className="space-y-3">
                <input type="hidden" name="next" value={next} />
                <input type="hidden" name="email" value={email} />
                <div className="space-y-1.5">
                  <Label htmlFor="code">Sign-in code</Label>
                  <Input
                    id="code"
                    name="code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9 ]{6,12}"
                    required
                    autoFocus
                  />
                </div>
                <Button type="submit" className="w-full" size="lg">
                  Sign in
                </Button>
              </form>
              <p className="text-center text-sm text-muted-foreground">
                Wrong email or no code?{" "}
                <Link
                  href={`/login?next=${encodeURIComponent(next)}`}
                  className="font-medium text-foreground underline underline-offset-4"
                >
                  Start again
                </Link>
              </p>
            </>
          ) : (
            <>
              <form action={sendEmailCode} className="space-y-3">
                <input type="hidden" name="next" value={next} />
                <div className="space-y-1.5">
                  <Label htmlFor="email">Work email</Label>
                  <Input id="email" name="email" type="email" autoComplete="email" required />
                </div>
                <Button type="submit" className="w-full" size="lg">
                  Email me a sign-in code
                </Button>
              </form>

              <div className="flex items-center gap-3 text-xs text-muted-foreground">
                <Separator className="flex-1" />
                or
                <Separator className="flex-1" />
              </div>

              <form action={signInWithGoogle}>
                <input type="hidden" name="next" value={next} />
                <Button type="submit" variant="outline" className="w-full" size="lg">
                  <GoogleIcon />
                  Continue with Google
                </Button>
              </form>
            </>
          )}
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
