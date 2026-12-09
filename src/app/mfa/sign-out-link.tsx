import { signOut } from "@/app/auth/actions";
import { Button } from "@/components/ui/button";

/** Lets an officer leave the 2FA screen (e.g. wrong account) without finishing it. */
export function MfaSignOut({ hint }: { hint: string }) {
  return (
    <form action={signOut} className="text-center text-sm text-muted-foreground">
      {hint}{" "}
      <Button type="submit" variant="link" className="h-auto p-0 font-medium text-foreground underline underline-offset-4">
        Sign out
      </Button>
    </form>
  );
}
