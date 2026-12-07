import {
  BadgeCheck,
  FileCheck,
  FileUp,
  GraduationCap,
  IdCard,
  LayoutDashboard,
  Layers,
  Mail,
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
  taskKey: string;
  description: string;
  related?: string[];
};

export type NavSection = { title: string; items: NavItem[] };

export const MEMBER_NAV: NavItem[] = [
  {
    title: "Dashboard",
    href: "/",
    icon: LayoutDashboard,
    taskKey: "MEM-11",
    description: "Status, grade, renewal date, dues balance and CPD progress.",
  },
  {
    title: "Profile",
    href: "/profile",
    icon: UserRound,
    taskKey: "MEM-12",
    description: "Edit your profile, photo and directory opt-in.",
  },
  {
    title: "Membership card",
    href: "/card",
    icon: IdCard,
    taskKey: "MEM-13",
    description: "Digital membership card with a QR code to your verify page.",
  },
  {
    title: "Dues & invoices",
    href: "/invoices",
    icon: Receipt,
    taskKey: "MEM-21",
    description: "Renewal invoices and bank-transfer proof upload.",
    related: ["MEM-20"],
  },
  {
    title: "CPD",
    href: "/cpd",
    icon: GraduationCap,
    taskKey: "MEM-23",
    description: "Log CPD activities and track yearly totals.",
  },
];

export const ADMIN_NAV: NavItem[] = [
  {
    title: "Dashboard",
    href: "/admin",
    icon: LayoutDashboard,
    taskKey: "MEM-25",
    description: "KPIs: members by status, renewals due, dues collected.",
  },
  {
    title: "Members",
    href: "/admin/members",
    icon: Users,
    taskKey: "MEM-16",
    description: "Search, filter, sort and page through members.",
    related: ["MEM-17", "MEM-19"],
  },
  {
    title: "Applications",
    href: "/admin/applications",
    icon: FileCheck,
    taskKey: "MEM-09",
    description: "Review, approve or reject membership applications.",
  },
  {
    title: "Grades",
    href: "/admin/grades",
    icon: Layers,
    taskKey: "MEM-07",
    description: "Membership grades: dues (PHP), billing period, required CPD hours.",
  },
  {
    title: "Dues & payments",
    href: "/admin/payments",
    icon: Wallet,
    taskKey: "MEM-21",
    description: "Review payment proofs and mark invoices as paid.",
    related: ["MEM-20", "MEM-22"],
  },
  {
    title: "CPD verification",
    href: "/admin/cpd",
    icon: BadgeCheck,
    taskKey: "MEM-24",
    description: "Verify CPD entries and see yearly summaries per member.",
  },
  {
    title: "Import / export",
    href: "/admin/import",
    icon: FileUp,
    taskKey: "MEM-18",
    description: "CSV import of members with a validation report, and CSV export.",
    related: ["MEM-19"],
  },
  {
    title: "Outbox",
    href: "/admin/outbox",
    icon: Mail,
    taskKey: "MEM-10",
    description: "Every email the app would send, stored in the outbox table.",
  },
];

/** Public pages (no sign-in). Not in the sidebar. */
export const PUBLIC_PAGES: Record<string, Omit<NavItem, "icon" | "href">> = {
  "/apply": {
    title: "Apply for membership",
    taskKey: "MEM-08",
    description: "Multi-step application form with grade selection and document upload.",
  },
  "/verify": {
    title: "Verify a member",
    taskKey: "MEM-14",
    description: "Public verification of a member's name, grade and status.",
  },
  "/directory": {
    title: "Member directory",
    taskKey: "MEM-15",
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
