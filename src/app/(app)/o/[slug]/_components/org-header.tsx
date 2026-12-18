import { OrgBanner } from "@/components/org-banner";
import { Badge } from "@/components/ui/badge";
import { canViewApplications } from "@/lib/domain/application-review";
import { canViewAuditLog } from "@/lib/domain/audit-log";
import { canViewDashboard } from "@/lib/domain/dashboard";
import { canManageCommunications, canViewOutbox } from "@/lib/domain/email-template";
import { canManageCustomFields } from "@/lib/domain/custom-field";
import { canViewOrgInvoices } from "@/lib/domain/invoices";
import { canManageOrganization } from "@/lib/domain/organization-settings";
import { canViewPayments } from "@/lib/domain/payments";
import { canViewRenewals } from "@/lib/domain/renewals";
import { getOrgLogoUrl } from "@/lib/org-logo";
import { accessLabel, type OrgSummary } from "@/lib/orgs";
import { OrgNav } from "./org-nav";

/** Org header: the branded banner (logo, name, brand colour) plus the org's own navigation. */
export async function OrgHeader({ org }: { org: OrgSummary }) {
  const base = `/o/${org.slug}`;
  return (
    <header className="mb-6 space-y-2">
      <OrgBanner name={org.name} logoUrl={await getOrgLogoUrl(org.logoPath)} color={org.primaryColor}>
        <Badge variant="secondary" className="shrink-0">
          {accessLabel(org.access)}
        </Badge>
      </OrgBanner>
      <OrgNav
        label={`${org.name} navigation`}
        items={[
          canViewDashboard(org.access) && { href: `${base}/dashboard`, label: "Dashboard" },
          { href: `${base}/levels`, label: "Levels" },
          canViewApplications(org.access) && { href: `${base}/applications`, label: "Applications" },
          canManageCustomFields(org.access) && { href: `${base}/fields`, label: "Join form" },
          canViewRenewals(org.access) && { href: `${base}/renewals`, label: "Renewals" },
          canViewOrgInvoices(org.access) && { href: `${base}/invoices`, label: "Invoices" },
          canViewPayments(org.access) && { href: `${base}/payments`, label: "Payments" },
          canManageCommunications(org.access) && { href: `${base}/announcements`, label: "Announcements" },
          canManageCommunications(org.access) && { href: `${base}/templates`, label: "Email templates" },
          canViewOutbox(org.access) && { href: `${base}/outbox`, label: "Outbox" },
          canManageOrganization(org.access) && { href: `${base}/settings`, label: "Settings" },
          canViewAuditLog(org.access) && { href: `${base}/audit`, label: "Audit log" },
          { href: base, label: "Public page", exact: true },
        ].filter((item) => item !== false)}
      />
    </header>
  );
}
