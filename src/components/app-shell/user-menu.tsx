"use client";

import { useTransition } from "react";
import { LogOut, MonitorX } from "lucide-react";

import { signOut, signOutEverywhere } from "@/app/auth/actions";
import { avatarKey, IllustratedAvatar } from "@/components/brand/illustrated-avatar";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { roleLabel, type Role } from "@/lib/auth/roles";

type UserMenuProps = {
  id: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  role: Role;
};

export function UserMenu({ id, name, email, avatarUrl, role }: UserMenuProps) {
  const [pending, startTransition] = useTransition();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {/* The avatar is decoration; the name comes from the screen-reader-only text (WCAG 2.5.3). */}
        <Button variant="ghost" size="icon" className="rounded-full">
          <span className="sr-only">Open user menu</span>
          <Avatar aria-hidden="true">
            {avatarUrl && <AvatarImage src={avatarUrl} alt="" referrerPolicy="no-referrer" />}
            <AvatarFallback className="bg-transparent">
              <IllustratedAvatar seed={avatarKey({ id, email, name })} className="size-full" />
            </AvatarFallback>
          </Avatar>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="font-normal">
          <p className="truncate text-sm font-medium">{name}</p>
          <p className="truncate text-xs text-muted-foreground">{email}</p>
          <Badge variant="secondary" className="mt-2">
            {roleLabel(role)}
          </Badge>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={pending}
          onSelect={() => startTransition(() => signOut())}
        >
          <LogOut aria-hidden="true" />
          {pending ? "Signing out…" : "Sign out"}
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={pending}
          onSelect={() => startTransition(() => signOutEverywhere())}
        >
          <MonitorX aria-hidden="true" />
          Sign out on all devices
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
