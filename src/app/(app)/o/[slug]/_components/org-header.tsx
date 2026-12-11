import Link from "next/link";

import { OrgBanner } from "@/components/org-banner";
import { Badge } from "@/components/ui/badge";
import { canViewApplications } from "@/lib/domain/application-review";
import { canViewAuditLog } from "@/lib/domain/audit-log";
import { canManageCustomFields } from "@/lib/domain/custom-field";
import { canViewOrgInvoices } from "@/lib/domain/invoices";
import { canManageOrganization } from "@/lib/domain/organization-settings";
import { canViewPayments } from "@/lib/domain/payments";
import { canViewRenewals } from "@/lib/domain/renewals";
import { getOrgLogoUrl } from "@/lib/org-logo";
import { accessLabel, type OrgSummary } from "@/lib/orgs";

const linkClass =
  "rounded-md px-3 py-1.5 text-sm font-medium text-foreground/80 outline-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50";

/** Org header: the branded banner (logo, name, brand colour) plus the org's own navigation. */
export function OrgHeader({ org }: { org: OrgSummary }) {
  const base = `/o/${org.slug}`;
  return (
    <header className="mb-6 space-y-2">
      <OrgBanner name={org.name} logoUrl={getOrgLogoUrl(org.logoPath)} color={org.primaryColor}>
        <Badge variant="secondary" className="shrink-0">
          {accessLabel(org.access)}
        </Badge>
      </OrgBanner>
      <nav aria-label={`${org.name} navigation`} className="flex flex-wrap gap-1">
        <Link href={`${base}/dashboard`} className={linkClass}>
          Dashboard
        </Link>
        <Link href={`${base}/levels`} className={linkClass}>
          Levels
        </Link>
        {canViewApplications(org.access) && (
          <Link href={`${base}/applications`} className={linkClass}>
            Applications
          </Link>
        )}
        {canManageCustomFields(org.access) && (
          <Link href={`${base}/fields`} className={linkClass}>
            Join form
          </Link>
        )}
        {canViewRenewals(org.access) && (
          <Link href={`${base}/renewals`} className={linkClass}>
            Renewals
          </Link>
        )}
        {canViewOrgInvoices(org.access) && (
          <Link href={`${base}/invoices`} className={linkClass}>
            Invoices
          </Link>
        )}
        {canViewPayments(org.access) && (
          <Link href={`${base}/payments`} className={linkClass}>
            Payments
          </Link>
        )}
        {canManageOrganization(org.access) && (
          <Link href={`${base}/settings`} className={linkClass}>
            Settings
          </Link>
        )}
        {canViewAuditLog(org.access) && (
          <Link href={`${base}/audit`} className={linkClass}>
            Audit log
          </Link>
        )}
        <Link href={base} className={linkClass}>
          Public landing page
        </Link>
      </nav>
    </header>
  );
}
