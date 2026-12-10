import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { sendEmailCode, signInWithGoogle, verifyEmailCode } from "@/app/auth/actions";
import { AuthCard } from "@/components/auth/auth-card";
import { CodeField } from "@/components/auth/code-field";
import { FormAlert } from "@/components/auth/form-alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { APP_NAME } from "@/config/app";
import { emailSchema } from "@/lib/auth/login-input";
import { isCodeStepError, signInErrorMessage, signInInfoMessage } from "@/lib/auth/sign-in-messages";
import { getCurrentUser } from "@/lib/auth/session";
import { getAllowedEmailDomain } from "@/lib/env";
import { safeNextPath } from "@/lib/routes";

export const metadata: Metadata = { title: "Sign in" };

const ERROR_ID = "sign-in-error";

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const params = await searchParams;
  const next = safeNextPath(typeof params.next === "string" ? params.next : null);
  const errorKey = typeof params.error === "string" ? params.error : null;
  const parsedEmail = emailSchema.safeParse(typeof params.email === "string" ? params.email : "");
  const email = parsedEmail.success ? parsedEmail.data : null;
  const codeStep = params.step === "code" && email !== null;

  if (await getCurrentUser()) redirect(next);

  const domain = getAllowedEmailDomain();
  const errorMessage = signInErrorMessage(errorKey, domain);
  const infoMessage = errorMessage ? null : signInInfoMessage({ signedOut: params.signed_out, resent: params.resent });
  // The field the error is about, so it is marked invalid and announced with the error.
  const codeErrorId = codeStep && isCodeStepError(errorKey) ? ERROR_ID : undefined;
  const emailErrorId = !codeStep && (errorKey === "email" || errorKey === "domain") ? ERROR_ID : undefined;

  return (
    <main className="flex min-h-dvh items-center justify-center bg-muted/40 p-4">
      <div className="w-full max-w-sm">
        <AuthCard
          icon={
            <span className="flex size-12 items-center justify-center rounded-xl bg-brand text-lg font-bold text-brand-foreground">
              {APP_NAME.charAt(0)}
            </span>
          }
          title={codeStep ? "Check your email" : `Sign in to ${APP_NAME}`}
          description={
            codeStep ? (
              <>
                We sent a 6-digit sign-in code to <strong className="font-medium text-foreground">{email}</strong>.
              </>
            ) : domain ? (
              `Use your @${domain} email address.`
            ) : (
              "Sign in to continue."
            )
          }
        >
          {infoMessage && <FormAlert tone="info">{infoMessage}</FormAlert>}
          {errorMessage && <FormAlert id={ERROR_ID}>{errorMessage}</FormAlert>}

          {codeStep ? (
            <div className="space-y-4">
              <form action={verifyEmailCode} className="space-y-3">
                <input type="hidden" name="next" value={next} />
                <input type="hidden" name="email" value={email} />
                <CodeField
                  label="6-digit code"
                  hint="Type or paste the code from the email. Spaces are fine."
                  errorId={codeErrorId}
                  autoFocus
                />
                <Button type="submit" className="w-full" size="lg">
                  Sign in
                </Button>
              </form>

              <form action={sendEmailCode}>
                <input type="hidden" name="next" value={next} />
                <input type="hidden" name="email" value={email} />
                <input type="hidden" name="resend" value="1" />
                <Button type="submit" variant="outline" className="w-full">
                  Send a new code
                </Button>
              </form>

              <p className="text-center text-sm text-muted-foreground">
                Wrong email?{" "}
                <Link
                  href={`/login?next=${encodeURIComponent(next)}`}
                  className="rounded-sm font-medium text-foreground underline underline-offset-4 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  Use a different email
                </Link>
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <form action={sendEmailCode} className="space-y-3">
                <input type="hidden" name="next" value={next} />
                <div className="space-y-1.5">
                  <Label htmlFor="email">Email address</Label>
                  <Input
                    id="email"
                    name="email"
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    autoCapitalize="none"
                    spellCheck={false}
                    required
                    autoFocus={Boolean(emailErrorId)}
                    aria-invalid={emailErrorId ? true : undefined}
                    aria-describedby={emailErrorId ? `email-hint ${emailErrorId}` : "email-hint"}
                    className="h-10"
                  />
                  <p id="email-hint" className="text-sm text-muted-foreground">
                    We will email you a 6-digit code. No password needed.
                  </p>
                </div>
                <Button type="submit" className="w-full" size="lg">
                  Email me a sign-in code
                </Button>
              </form>

              <div className="flex items-center gap-3 text-sm text-muted-foreground" role="separator" aria-label="or">
                <span aria-hidden="true" className="h-px flex-1 bg-border" />
                <span aria-hidden="true">or</span>
                <span aria-hidden="true" className="h-px flex-1 bg-border" />
              </div>

              <form action={signInWithGoogle}>
                <input type="hidden" name="next" value={next} />
                <Button type="submit" variant="outline" className="w-full" size="lg">
                  <GoogleIcon />
                  Continue with Google
                </Button>
              </form>
            </div>
          )}
        </AuthCard>
      </div>
    </main>
  );
}

function GoogleIcon() {
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" className="size-4">
      <path
        fill="currentColor"
        d="M21.35 11.1H12v2.98h5.35c-.23 1.5-1.68 4.4-5.35 4.4-3.22 0-5.85-2.67-5.85-5.96S8.78 6.56 12 6.56c1.83 0 3.06.78 3.76 1.45l2.56-2.47C16.68 4 14.55 3 12 3 7.03 3 3 7.03 3 12s4.03 9 9 9c5.2 0 8.64-3.65 8.64-8.8 0-.59-.06-1.04-.14-1.48z"
      />
    </svg>
  );
}
