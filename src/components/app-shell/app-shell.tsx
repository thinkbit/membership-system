import Link from "next/link";

import { ThemeToggle } from "@/components/theme-toggle";
import { APP_NAME, APP_SHORT_NAME } from "@/config/app";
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

      <header className="sticky top-0 z-40 flex h-(--header-height) items-center gap-2 border-b bg-background/95 px-3 backdrop-blur md:px-6">
        <MobileNav role={user.role} />
        <Link
          href={user.role === "admin" ? "/admin" : "/"}
          className="flex items-center gap-2 rounded-md font-semibold outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <span
            aria-hidden="true"
            className="flex size-8 items-center justify-center rounded-lg bg-brand text-sm font-bold text-brand-foreground"
          >
            {APP_NAME.charAt(0)}
          </span>
          <span className="hidden sm:inline">{APP_NAME}</span>
          <span className="sr-only sm:hidden">{APP_SHORT_NAME}</span>
        </Link>
        <OrgSwitcher orgs={orgs} />
        <div className="ml-auto flex items-center gap-1">
          <ThemeToggle />
          <UserMenu name={user.name} email={user.email} avatarUrl={user.avatarUrl} role={user.role} />
        </div>
      </header>

      <div className="flex flex-1">
        <aside className="sticky top-(--header-height) hidden h-[calc(100vh-var(--header-height))] w-(--sidebar-width) shrink-0 overflow-y-auto border-r bg-sidebar md:block">
          <SidebarNav role={user.role} />
        </aside>
        <main id="main-content" tabIndex={-1} className="min-w-0 flex-1 p-4 outline-none md:p-8">
          <div className="mx-auto w-full max-w-6xl">{children}</div>
        </main>
      </div>
    </div>
  );
}
