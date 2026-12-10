import { describe, expect, it } from "vitest";

import { canReviewApplications, canViewApplications } from "@/lib/domain/application-review";
import { canViewDashboard } from "@/lib/domain/dashboard";
import { canViewMembers } from "@/lib/domain/member-list";
import { canManageLevels } from "@/lib/domain/membership-level";
import { canManageOrganization } from "@/lib/domain/organization-settings";
import { hasRole, normalizeRole } from "./roles";
import { isOfficerRole, officerMfaStep } from "./mfa-rules";

/*
 * Role guard matrix (MEM-02-3): one row per access level a user can have in an org, so a change to
 * any guard that lets the wrong role through fails here. "member" = claimed member without an
 * officer role; "platform_admin" = ThinkBIT operator (read-only); null = not part of the org.
 */
const ACCESS = ["owner", "admin", "treasurer", "member", "platform_admin", null] as const;
type Access = (typeof ACCESS)[number];

const EXPECTED: Record<string, Record<string, boolean>> = {
  canManageOrganization: { owner: true, admin: true, treasurer: false, member: false, platform_admin: false, null: false },
  canManageLevels: { owner: true, admin: true, treasurer: false, member: false, platform_admin: false, null: false },
  canReviewApplications: { owner: true, admin: true, treasurer: false, member: false, platform_admin: false, null: false },
  canViewApplications: { owner: true, admin: true, treasurer: false, member: false, platform_admin: true, null: false },
  canViewMembers: { owner: true, admin: true, treasurer: true, member: false, platform_admin: true, null: false },
  canViewDashboard: { owner: true, admin: true, treasurer: true, member: false, platform_admin: true, null: false },
  isOfficerRole: { owner: true, admin: true, treasurer: true, member: false, platform_admin: false, null: false },
};

const GUARDS: Record<string, (access: Access) => boolean> = {
  canManageOrganization,
  canManageLevels,
  canReviewApplications,
  canViewApplications,
  canViewMembers,
  canViewDashboard,
  isOfficerRole,
};

describe("org role guards", () => {
  for (const [name, guard] of Object.entries(GUARDS)) {
    it.each(ACCESS)(`${name}(%s)`, (access) => {
      expect(guard(access)).toBe(EXPECTED[name][String(access)]);
    });
  }

  it("treats unknown or look-alike roles as no access", () => {
    for (const guard of Object.values(GUARDS)) {
      for (const junk of ["Owner", "ADMIN", " owner", "superuser", ""]) {
        expect(guard(junk as Access), junk).toBe(false);
      }
    }
  });
});

describe("officers need 2FA, members never do", () => {
  it.each(ACCESS)("access %s", (access) => {
    const isOfficer = isOfficerRole(access);
    const noFactor = officerMfaStep({ isOfficer, hasVerifiedFactor: false, aal: "aal1" });
    const notPassed = officerMfaStep({ isOfficer, hasVerifiedFactor: true, aal: "aal1" });
    const passed = officerMfaStep({ isOfficer, hasVerifiedFactor: true, aal: "aal2" });
    if (isOfficer) {
      expect([noFactor, notPassed, passed]).toEqual(["enrol", "verify", "done"]);
    } else {
      expect([noFactor, notPassed, passed]).toEqual(["not_required", "not_required", "not_required"]);
    }
  });

  it("an aal2 session without a verified factor still has to enrol", () => {
    expect(officerMfaStep({ isOfficer: true, hasVerifiedFactor: false, aal: "aal2" })).toBe("enrol");
  });
});

describe("platform role guard", () => {
  it.each([
    ["admin", "admin", true],
    ["admin", "member", true],
    ["member", "admin", false],
    ["member", "member", true],
  ] as const)("hasRole(%s, %s) = %s", (role, required, expected) => {
    expect(hasRole(role, required)).toBe(expected);
  });

  it("a missing or unknown user_roles value is a plain member, never admin", () => {
    for (const raw of [null, undefined, "owner", "treasurer", "Admin", 1]) {
      expect(normalizeRole(raw)).toBe("member");
      expect(hasRole(normalizeRole(raw), "admin")).toBe(false);
    }
  });
});
