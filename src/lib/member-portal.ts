import { cache } from "react";

import { requireUser } from "@/lib/auth/session";
import { buildDashboardSummary, isUuid, MEMBER_PHOTO_BUCKET, type DashboardSummary } from "@/lib/domain/member-portal";
import { isMemberStatus, type MemberStatus } from "@/lib/domain/member-status";
import { createClient } from "@/lib/supabase/server";

/**
 * Member portal data (MEM-08). Every query filters on the signed-in user's own rows
 * (members.profile_id = auth user), not only on RLS: an org officer can read every member of
 * their org through RLS, but the portal must only ever show the caller's own membership.
 */

export class PortalLoadError extends Error {
  constructor(what: string) {
    super(`Could not load ${what}.`);
    this.name = "PortalLoadError";
  }
}

export type MyProfile = {
  id: string;
  email: string;
  displayName: string | null;
  phone: string | null;
  photoPath: string | null;
};

export type PortalMembership = {
  memberId: string;
  orgId: string;
  orgName: string;
  orgSlug: string;
  /** Path in bucket org-logos, or null. */
  orgLogoPath: string | null;
  /** Brand colour (#RRGGBB) or null. */
  orgColor: string | null;
  memberNo: string | null;
  fullName: string;
  joinedOn: string | null;
  /** MEM-08-5: the org has turned on its member directory (settings.directory_enabled). */
  directoryEnabled: boolean;
  summary: DashboardSummary;
};

export type OpenInvoice = {
  id: string;
  invoiceNo: string;
  amountCentavos: number;
  dueOn: string;
  periodStart: string | null;
  periodEnd: string | null;
};

type MemberRow = {
  id: string;
  org_id: string;
  level_id: string;
  member_no: string | null;
  full_name: string;
  status: string;
  joined_on: string | null;
  expires_on: string | null;
};

const MEMBER_COLUMNS = "id, org_id, level_id, member_no, full_name, status, joined_on, expires_on";

/** The signed-in user's profile (display name, phone, photo path). Cached per request. */
export const getMyProfile = cache(async (): Promise<MyProfile> => {
  const user = await requireUser();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("id, email, display_name, phone, photo_path")
    .eq("id", user.id)
    .maybeSingle();
  if (error) throw new PortalLoadError("your profile");
  return {
    id: user.id,
    email: user.email,
    displayName: data?.display_name ?? null,
    phone: data?.phone ?? null,
    photoPath: data?.photo_path ?? null,
  };
});

/** Short-lived signed URL for a private member photo, or null (no photo, or it cannot be read). */
export async function getProfilePhotoUrl(photoPath: string | null): Promise<string | null> {
  if (!photoPath) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.storage.from(MEMBER_PHOTO_BUCKET).createSignedUrl(photoPath, 60 * 60);
  return error || !data ? null : data.signedUrl;
}

async function toPortalMemberships(rows: MemberRow[], now: Date): Promise<PortalMembership[]> {
  if (rows.length === 0) return [];
  const supabase = await createClient();
  const memberIds = rows.map((r) => r.id);
  const orgIds = [...new Set(rows.map((r) => r.org_id))];
  const levelIds = [...new Set(rows.map((r) => r.level_id))];

  const [orgs, levels, invoices] = await Promise.all([
    supabase.from("organizations").select("id, name, slug, logo_path, primary_color, settings").in("id", orgIds),
    supabase.from("membership_levels").select("id, org_id, name").in("id", levelIds),
    supabase.from("invoices").select("member_id, amount_centavos, status").in("member_id", memberIds).eq("status", "open"),
  ]);
  if (orgs.error || levels.error || invoices.error) throw new PortalLoadError("your memberships");

  const orgById = new Map(orgs.data.map((o) => [o.id, o]));
  const levelByKey = new Map(levels.data.map((l) => [`${l.org_id}/${l.id}`, l.name]));

  return rows
    .flatMap((r): PortalMembership[] => {
      const org = orgById.get(r.org_id);
      if (!org || !isMemberStatus(r.status)) return [];
      const status: MemberStatus = r.status;
      return [
        {
          memberId: r.id,
          orgId: r.org_id,
          orgName: org.name,
          orgSlug: org.slug,
          orgLogoPath: org.logo_path,
          orgColor: org.primary_color,
          memberNo: r.member_no,
          fullName: r.full_name,
          joinedOn: r.joined_on,
          directoryEnabled: org.settings?.directory_enabled === true,
          summary: buildDashboardSummary({
            member: { status, expires_on: r.expires_on },
            levelName: levelByKey.get(`${r.org_id}/${r.level_id}`) ?? null,
            invoices: invoices.data.filter((i) => i.member_id === r.id),
            now,
          }),
        },
      ];
    })
    .sort((a, b) => a.orgName.localeCompare(b.orgName));
}

/** Dashboard summaries of every membership linked to the signed-in user, sorted by org name. */
export const getMyPortalMemberships = cache(async (): Promise<PortalMembership[]> => {
  const user = await requireUser();
  const supabase = await createClient();
  const { data, error } = await supabase.from("members").select(MEMBER_COLUMNS).eq("profile_id", user.id);
  if (error) throw new PortalLoadError("your memberships");
  return toPortalMemberships(data ?? [], new Date());
});

/**
 * One of the signed-in user's own memberships, or null when the id is malformed, unknown, or
 * belongs to someone else (including members an officer can otherwise see): pages show 404.
 */
export const getMyPortalMembership = cache(async (memberId: string): Promise<PortalMembership | null> => {
  if (!isUuid(memberId)) return null;
  const user = await requireUser();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("members")
    .select(MEMBER_COLUMNS)
    .eq("id", memberId)
    .eq("profile_id", user.id)
    .maybeSingle();
  if (error) throw new PortalLoadError("this membership");
  if (!data) return null;
  const [membership] = await toPortalMemberships([data], new Date());
  return membership ?? null;
});

/** Open invoices of one of the caller's own memberships (check ownership first), oldest due first. */
export async function getMyOpenInvoices(membership: Pick<PortalMembership, "memberId" | "orgId">): Promise<OpenInvoice[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("invoices")
    .select("id, invoice_no, amount_centavos, due_on, period_start, period_end")
    .eq("org_id", membership.orgId)
    .eq("member_id", membership.memberId)
    .eq("status", "open")
    .order("due_on", { ascending: true })
    .order("invoice_no", { ascending: true });
  if (error) throw new PortalLoadError("your open invoices");
  return (data ?? []).map((i) => ({
    id: i.id,
    invoiceNo: i.invoice_no,
    amountCentavos: i.amount_centavos,
    dueOn: i.due_on,
    periodStart: i.period_start,
    periodEnd: i.period_end,
  }));
}
