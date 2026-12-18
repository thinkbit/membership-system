import type { ReactNode } from "react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

/**
 * The card used by every sign-in and 2FA screen (MEM-02-4), so /login, /mfa/setup and
 * /mfa/verify share one layout: decorative icon, one <h1>, a short description, then the form.
 * Long text such as an email address wraps instead of widening the card at 375 px.
 */
export function AuthCard({
  icon,
  title,
  description,
  children,
}: {
  icon: ReactNode;
  title: string;
  description: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card className="w-full [overflow-wrap:anywhere]">
      <CardHeader className="text-center">
        <div aria-hidden="true" className="mx-auto mb-2">
          {icon}
        </div>
        <CardTitle className="text-2xl font-bold tracking-tight">
          <h1>{title}</h1>
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">{children}</CardContent>
    </Card>
  );
}
