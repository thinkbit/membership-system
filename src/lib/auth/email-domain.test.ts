import { describe, expect, it } from "vitest";

import { getEmailDomain, isAllowedEmailDomain, parseAllowedDomains } from "./email-domain";

describe("getEmailDomain", () => {
  it("extracts and lowercases the domain", () => {
    expect(getEmailDomain("Juan.Dela.Cruz@Example.COM")).toBe("example.com");
  });

  it("returns null for missing or malformed emails", () => {
    expect(getEmailDomain(undefined)).toBeNull();
    expect(getEmailDomain("")).toBeNull();
    expect(getEmailDomain("no-at-sign")).toBeNull();
    expect(getEmailDomain("@example.com")).toBeNull();
    expect(getEmailDomain("user@")).toBeNull();
  });
});

describe("parseAllowedDomains", () => {
  it("supports a comma-separated list and strips @ and whitespace", () => {
    expect(parseAllowedDomains(" Example.com, @example.org ,")).toEqual([
      "example.com",
      "example.org",
    ]);
  });
});

describe("isAllowedEmailDomain", () => {
  it("allows an exact domain match, case-insensitively", () => {
    expect(isAllowedEmailDomain("user@EXAMPLE.com", "example.com")).toBe(true);
  });

  it("rejects other domains, subdomains and look-alikes", () => {
    expect(isAllowedEmailDomain("user@gmail.com", "example.com")).toBe(false);
    expect(isAllowedEmailDomain("user@sub.example.com", "example.com")).toBe(false);
    expect(isAllowedEmailDomain("user@example.com.evil.io", "example.com")).toBe(false);
    expect(isAllowedEmailDomain("user@notexample.com", "example.com")).toBe(false);
  });

  it("fails closed when no domain is configured", () => {
    expect(isAllowedEmailDomain("user@example.com", "")).toBe(false);
    expect(isAllowedEmailDomain("user@example.com", undefined)).toBe(false);
  });
});
