import {
  FileCheck,
  FileUp,
  IdCard,
  LayoutDashboard,
  Layers,
  Mail,
  Megaphone,
  Receipt,
  UserRound,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";

import type { Role } from "@/lib/auth/roles";

/**
 * Sidebar navigation. `taskKey` is the backlog task that builds the page
 * (see the GitHub issue with the same key). When you implement a page, replace
 * its <PlaceholderPage /> but keep the nav entry.
 */
export type NavItem = {
  title: string;
  href: string;
  icon: LucideIcon;
  taskKey: ModuleKey;
  description: string;
  related?: ModuleKey[];
};

export type NavSection = { title: string; items: NavItem[] };

/** Real backlog modules (see SCOPE.md). Every nav entry maps to one of these keys. */
export const MODULE_KEYS = [
  "MEM-01",
  "MEM-02",
  "MEM-03",
  "MEM-04",
  "MEM-05",
  "MEM-06",
  "MEM-07",
  "MEM-08",
  "MEM-09",
  "MEM-10",
] as const;

export type ModuleKey = (typeof MODULE_KEYS)[number];

export const MEMBER_NAV: NavItem[] = [
  {
    title: "Dashboard",
    href: "/",
    icon: LayoutDashboard,
    taskKey: "MEM-08",
    description: "Your status, level, expiry date, open dues and quick actions.",
  },
  {
    title: "Profile",
    href: "/profile",
    icon: UserRound,
    taskKey: "MEM-08",
    description: "Edit your profile, photo and directory opt-in.",
  },
  {
    title: "Membership card",
    href: "/card",
    icon: IdCard,
    taskKey: "MEM-08",
    description: "Digital membership card with a QR code to your verify page.",
  },
  {
    title: "Dues & invoices",
    href: "/invoices",
    icon: Receipt,
    taskKey: "MEM-06",
    description: "Open invoices and GCash or bank-transfer proof upload.",
    related: ["MEM-07"],
  },
  {
    title: "Announcements",
    href: "/announcements",
    icon: Megaphone,
    taskKey: "MEM-09",
    description: "Announcements your organizations sent you.",
  },
];

export const ADMIN_NAV: NavItem[] = [
  {
    title: "Dashboard",
    href: "/admin",
    icon: LayoutDashboard,
    taskKey: "MEM-10",
    description: "KPIs: members by status, renewals due, dues collected.",
  },
  {
    title: "Members",
    href: "/admin/members",
    icon: Users,
    taskKey: "MEM-05",
    description: "Search, filter, sort and page through members.",
  },
  {
    title: "Applications",
    href: "/admin/applications",
    icon: FileCheck,
    taskKey: "MEM-04",
    description: "Review, approve or reject membership applications.",
  },
  {
    title: "Membership levels",
    href: "/admin/levels",
    icon: Layers,
    taskKey: "MEM-03",
    description: "Levels with dues (PHP), billing period and approval rules.",
  },
  {
    title: "Dues & payments",
    href: "/admin/payments",
    icon: Wallet,
    taskKey: "MEM-06",
    description: "Confirm or reject payment proofs, issue receipts and waivers.",
    related: ["MEM-07"],
  },
  {
    title: "Import / export",
    href: "/admin/import",
    icon: FileUp,
    taskKey: "MEM-05",
    description: "CSV import of members with a validation report, and CSV export.",
  },
  {
    title: "Outbox",
    href: "/admin/outbox",
    icon: Mail,
    taskKey: "MEM-09",
    description: "Every email the app would send, stored in the outbox table.",
  },
];

/** Public pages (no sign-in). Not in the sidebar. */
export const PUBLIC_PAGES: Record<string, Omit<NavItem, "icon" | "href">> = {
  "/apply": {
    title: "Apply for membership",
    taskKey: "MEM-04",
    description: "Join page: pick a level, fill in the required fields and accept the privacy notice.",
  },
  "/verify": {
    title: "Verify a member",
    taskKey: "MEM-08",
    description: "Public verification of a member's name, level and Active or Lapsed status.",
  },
  "/directory": {
    title: "Member directory",
    taskKey: "MEM-08",
    description: "Opt-in directory of active members with search and filters.",
  },
};

export function getNavSections(role: Role): NavSection[] {
  return role === "admin"
    ? [{ title: "Administration", items: ADMIN_NAV }]
    : [{ title: "My membership", items: MEMBER_NAV }];
}

export function findNavItem(href: string): NavItem | undefined {
  return [...MEMBER_NAV, ...ADMIN_NAV].find((item) => item.href === href);
}

/** True when `href` is the active nav item for `pathname` (root items match exactly). */
export function isNavItemActive(href: string, pathname: string): boolean {
  if (href === "/" || href === "/admin") return pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}
