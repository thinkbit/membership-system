/** Centered layout for the officer 2FA screens (outside the app shell, like /login). */
export default function MfaLayout({ children }: LayoutProps<"/mfa">) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/40 p-4">
      <div className="w-full max-w-md">{children}</div>
    </main>
  );
}
