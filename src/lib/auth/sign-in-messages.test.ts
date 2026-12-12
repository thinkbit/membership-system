import { describe, expect, it } from "vitest";

import { isCodeStepError, signInErrorMessage, signInInfoMessage } from "./sign-in-messages";

describe("signInErrorMessage", () => {
  it("returns null without an error", () => {
    expect(signInErrorMessage(null, "example.com")).toBeNull();
    expect(signInErrorMessage("", "example.com")).toBeNull();
  });

  it("tells the user what to do next", () => {
    expect(signInErrorMessage("code", "example.com")).toMatch(/send a new code/i);
    expect(signInErrorMessage("domain", "example.com")).toMatch(/use your @example\.com email/i);
    expect(signInErrorMessage("rate", "example.com")).toMatch(/wait a minute/i);
    expect(signInErrorMessage("code_format", "example.com")).toMatch(/6-digit code/);
  });

  it("explains a missing domain setting instead of showing an empty domain", () => {
    expect(signInErrorMessage("domain", "")).not.toContain("@.");
    expect(signInErrorMessage("domain", "")).toMatch(/ALLOWED_EMAIL_DOMAIN/);
  });

  it("falls back to the generic message for unknown keys", () => {
    expect(signInErrorMessage("<script>", "example.com")).toBe(signInErrorMessage("auth", "example.com"));
    expect(signInErrorMessage("toString", "example.com")).toBe(signInErrorMessage("auth", "example.com"));
  });
});

describe("isCodeStepError", () => {
  it("keeps the code step for code and rate errors only", () => {
    expect(isCodeStepError("code")).toBe(true);
    expect(isCodeStepError("code_format")).toBe(true);
    expect(isCodeStepError("rate")).toBe(true);
    expect(isCodeStepError("domain")).toBe(false);
    expect(isCodeStepError(null)).toBe(false);
  });
});

describe("signInInfoMessage", () => {
  it("confirms sign-out everywhere and a resent code", () => {
    expect(signInInfoMessage({ signedOut: "all" })).toMatch(/all your devices/);
    expect(signInInfoMessage({ resent: "1" })).toMatch(/new code/);
    expect(signInInfoMessage({})).toBeNull();
  });
});
