import Link from "next/link";

import { BrandStripe, Wordmark } from "@/components/brand/brand";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";

// Public pages (no sign-in): /apply, /directory, /verify/*. Never show private data here.
export default function PublicLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex flex-col border-b bg-card text-card-foreground">
        <BrandStripe />
        <div className="flex h-(--header-height) items-center gap-2 px-4 md:px-8">
          <Link
            href="/directory"
            className="flex items-center rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <Wordmark />
          </Link>
          <div className="ml-auto flex items-center gap-2">
            <ThemeToggle />
            <Button asChild variant="outline" size="sm">
              <Link href="/login">Sign in</Link>
            </Button>
          </div>
        </div>
      </header>
      <main id="main-content" className="flex-1 p-4 md:p-8">
        <div className="mx-auto w-full max-w-5xl">{children}</div>
      </main>
    </div>
  );
}
