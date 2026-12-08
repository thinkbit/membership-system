import { AppShell } from "@/components/app-shell/app-shell";
import { requireUser } from "@/lib/auth/session";
import { accessLabel, getMyOrganizations } from "@/lib/orgs";

// Every page in the (app) group requires a signed-in user.
export default async function AppLayout({ children }: LayoutProps<"/">) {
  const user = await requireUser();
  const orgs = (await getMyOrganizations()).map((o) => ({
    slug: o.slug,
    name: o.name,
    roleLabel: accessLabel(o.access),
  }));
  return (
    <AppShell user={user} orgs={orgs}>
      {children}
    </AppShell>
  );
}
