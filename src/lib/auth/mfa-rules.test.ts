import { describe, expect, it } from "vitest";

import {
  hasVerifiedTotp,
  isOfficerRole,
  mfaStepPath,
  normalizeAal,
  officerMfaStep,
  qrCodeSrc,
  totpCodeSchema,
} from "./mfa-rules";

describe("isOfficerRole", () => {
  it("treats owner, admin and treasurer as officers", () => {
    expect(isOfficerRole("owner")).toBe(true);
    expect(isOfficerRole("admin")).toBe(true);
    expect(isOfficerRole("treasurer")).toBe(true);
  });

  it("does not treat members, platform admins or junk as officers", () => {
    expect(isOfficerRole("member")).toBe(false);
    expect(isOfficerRole("platform_admin")).toBe(false);
    expect(isOfficerRole(null)).toBe(false);
  });
});

describe("normalizeAal", () => {
  it("only accepts aal2 as a passed 2FA", () => {
    expect(normalizeAal("aal2")).toBe("aal2");
    expect(normalizeAal("aal1")).toBe("aal1");
    expect(normalizeAal(undefined)).toBe("aal1");
    expect(normalizeAal("aal3")).toBe("aal1");
  });
});

describe("officerMfaStep", () => {
  it("never asks a member without an officer role, whatever their factors", () => {
    expect(officerMfaStep({ isOfficer: false, hasVerifiedFactor: false, aal: "aal1" })).toBe("not_required");
    expect(officerMfaStep({ isOfficer: false, hasVerifiedFactor: true, aal: "aal1" })).toBe("not_required");
  });

  it("makes an officer without an authenticator app enrol first", () => {
    expect(officerMfaStep({ isOfficer: true, hasVerifiedFactor: false, aal: "aal1" })).toBe("enrol");
  });

  it("makes an enrolled officer enter a code after sign-in", () => {
    expect(officerMfaStep({ isOfficer: true, hasVerifiedFactor: true, aal: "aal1" })).toBe("verify");
  });

  it("lets an officer through once the session passed 2FA", () => {
    expect(officerMfaStep({ isOfficer: true, hasVerifiedFactor: true, aal: "aal2" })).toBe("done");
  });
});

describe("mfaStepPath", () => {
  it("sends each step to its page and keeps a safe next path", () => {
    expect(mfaStepPath("enrol", "/o/club/levels")).toBe("/mfa/setup?next=%2Fo%2Fclub%2Flevels");
    expect(mfaStepPath("verify", "/")).toBe("/mfa/verify");
  });

  it("drops external redirect targets", () => {
    expect(mfaStepPath("verify", "https://evil.example.com")).toBe("/mfa/verify");
    expect(mfaStepPath("enrol", "//evil.example.com")).toBe("/mfa/setup");
  });

  it("returns null when nothing is needed", () => {
    expect(mfaStepPath("done", "/o/club")).toBeNull();
    expect(mfaStepPath("not_required", "/o/club")).toBeNull();
  });
});

describe("hasVerifiedTotp", () => {
  it("needs a verified TOTP factor", () => {
    expect(hasVerifiedTotp([{ factor_type: "totp", status: "verified" }])).toBe(true);
    expect(hasVerifiedTotp([{ factor_type: "totp", status: "unverified" }])).toBe(false);
    expect(hasVerifiedTotp([{ factor_type: "phone", status: "verified" }])).toBe(false);
    expect(hasVerifiedTotp(undefined)).toBe(false);
  });
});

describe("totpCodeSchema", () => {
  it("accepts 6 digits with optional spaces", () => {
    expect(totpCodeSchema.parse("123456")).toBe("123456");
    expect(totpCodeSchema.parse(" 123 456 ")).toBe("123456");
    expect(totpCodeSchema.parse("123-456")).toBe("123456");
  });

  it("rejects other lengths and letters", () => {
    for (const bad of ["", "12345", "1234567", "12a456"]) {
      expect(totpCodeSchema.safeParse(bad).success, bad).toBe(false);
    }
  });
});

describe("qrCodeSrc", () => {
  it("keeps data URLs and encodes raw SVG", () => {
    expect(qrCodeSrc("data:image/svg+xml;utf-8,<svg/>")).toBe("data:image/svg+xml;utf-8,<svg/>");
    expect(qrCodeSrc("<svg/>")).toBe("data:image/svg+xml;utf-8,%3Csvg%2F%3E");
  });
});
