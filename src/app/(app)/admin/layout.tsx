import { requireRole } from "@/lib/auth/session";

// Second line of defense after src/proxy.ts: every /admin page requires the admin role.
export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  await requireRole("admin");
  return children;
}
