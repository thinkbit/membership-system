import Link from "next/link";

import { BrandStripe, ProductMark, Wordmark } from "@/components/brand/brand";
import { ThemeToggle } from "@/components/theme-toggle";
import { APP_SHORT_NAME } from "@/config/app";
import type { CurrentUser } from "@/lib/auth/session";
import { MobileNav } from "./mobile-nav";
import { OrgSwitcher, type SwitcherOrg } from "./org-switcher";
import { SidebarNav } from "./sidebar-nav";
import { UserMenu } from "./user-menu";

/** Header + role-based sidebar (sheet on mobile) + main content area. */
export function AppShell({
  user,
  orgs,
  children,
}: {
  user: CurrentUser;
  orgs: SwitcherOrg[];
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#main-content"
        className="sr-only z-50 rounded-md bg-background px-4 py-2 focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:ring-[3px] focus:ring-ring/50"
      >
        Skip to content
      </a>

      {/* Light header with the Labs stripe on top (UI.md "Brand"). */}
      <header className="sticky top-0 z-40 flex h-(--header-height) flex-col border-b bg-card text-card-foreground">
        <BrandStripe />
        <div className="flex min-h-0 flex-1 items-center gap-2 px-3 md:px-6">
          <MobileNav role={user.role} />
          <Link
            href={user.role === "admin" ? "/admin" : "/"}
            className="mr-2 flex items-center rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <Wordmark className="hidden sm:flex" />
            <span className="flex sm:hidden">
              <ProductMark />
              <span className="sr-only">{APP_SHORT_NAME}</span>
            </span>
          </Link>
          <OrgSwitcher orgs={orgs} />
          <div className="ml-auto flex items-center gap-1">
            <ThemeToggle />
            <UserMenu id={user.id} name={user.name} email={user.email} avatarUrl={user.avatarUrl} role={user.role} />
          </div>
        </div>
      </header>

      <div className="flex flex-1">
        {/* The white rail runs the full page height; the nav inside stays in view while scrolling. */}
        <aside className="hidden w-(--sidebar-width) shrink-0 border-r bg-sidebar md:block">
          <div className="sticky top-(--header-height) h-[calc(100vh-var(--header-height))] overflow-y-auto">
            <SidebarNav role={user.role} />
          </div>
        </aside>
        <main id="main-content" tabIndex={-1} className="min-w-0 flex-1 p-4 outline-none md:p-8">
          <div className="mx-auto w-full max-w-6xl">{children}</div>
        </main>
      </div>
    </div>
  );
}
