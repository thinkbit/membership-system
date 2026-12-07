import Link from "next/link";

import { Button } from "@/components/ui/button";
import { APP_NAME } from "@/config/app";

// Public pages (no sign-in): /apply, /directory, /verify/*. Never show private data here.
export default function PublicLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex h-(--header-height) items-center gap-2 border-b px-4 md:px-8">
        <Link
          href="/directory"
          className="flex items-center gap-2 rounded-md font-semibold outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <span
            aria-hidden="true"
            className="flex size-8 items-center justify-center rounded-lg bg-brand text-sm font-bold text-brand-foreground"
          >
            {APP_NAME.charAt(0)}
          </span>
          {APP_NAME}
        </Link>
        <Button asChild variant="outline" size="sm" className="ml-auto">
          <Link href="/login">Sign in</Link>
        </Button>
      </header>
      <main id="main-content" className="flex-1 p-4 md:p-8">
        <div className="mx-auto w-full max-w-5xl">{children}</div>
      </main>
    </div>
  );
}
