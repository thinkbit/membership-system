"use client";

import { Building2, Check, ChevronsUpDown, Plus } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export type SwitcherOrg = { slug: string; name: string; roleLabel: string };

/** Slug of the org in the current URL (/o/<slug>/...), or null. */
function currentSlug(pathname: string): string | null {
  const match = /^\/o\/([^/]+)/.exec(pathname);
  return match && match[1] !== "new" ? match[1] : null;
}

export function OrgSwitcher({ orgs }: { orgs: SwitcherOrg[] }) {
  const pathname = usePathname();
  const router = useRouter();
  const active = orgs.find((o) => o.slug === currentSlug(pathname));

  return (
    // Not modal: a modal menu hides the rest of the page with aria-hidden while its links stay
    // focusable (axe aria-hidden-focus, serious). Escape and choosing an org still close it and
    // return focus to the button.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        {/* No aria-label: the accessible name must contain the visible org name (WCAG 2.5.3). */}
        <Button variant="outline" size="sm" className="max-w-48 gap-2">
          <Building2 aria-hidden="true" />
          <span className="sr-only">{active ? "Switch organization, current: " : "Switch organization: "}</span>
          <span className="truncate">{active?.name ?? "Organizations"}</span>
          <ChevronsUpDown aria-hidden="true" className="opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel>Your organizations</DropdownMenuLabel>
        {orgs.length === 0 && (
          <p className="px-2 py-1.5 text-sm text-muted-foreground">You are not part of an organization yet.</p>
        )}
        {orgs.map((org) => (
          <DropdownMenuItem key={org.slug} onSelect={() => router.push(`/o/${org.slug}/dashboard`)}>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate font-medium">{org.name}</span>
              <span className="text-xs text-muted-foreground">{org.roleLabel}</span>
            </span>
            {org.slug === active?.slug && (
              <>
                <Check aria-hidden="true" className="size-4" />
                <span className="sr-only">(current organization)</span>
              </>
            )}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/o/new">
            <Plus aria-hidden="true" />
            Create organization
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
