import { describe, expect, it } from "vitest";

import { emailSchema, otpSchema, verifyCodeSchema } from "./login-input";

describe("emailSchema", () => {
  it("normalizes and accepts any domain (attendees are external)", () => {
    expect(emailSchema.parse("  Sample.Attendee@Example.PH ")).toBe("sample.attendee@example.ph");
    expect(emailSchema.parse("someone@example.com")).toBe("someone@example.com");
  });

  it("rejects malformed emails", () => {
    for (const bad of ["", "no-at-sign", "@example.com", "user@", `${"a".repeat(250)}@example.com`]) {
      expect(emailSchema.safeParse(bad).success, bad).toBe(false);
    }
  });
});

describe("otpSchema", () => {
  it("accepts 6-10 digits and strips spaces", () => {
    expect(otpSchema.parse("123 456")).toBe("123456");
    expect(otpSchema.parse("1234567890")).toBe("1234567890");
  });

  it("accepts a pasted code with dashes or line breaks", () => {
    expect(otpSchema.parse("123-456")).toBe("123456");
    expect(otpSchema.parse(" 123456\n")).toBe("123456");
  });

  it("rejects letters and wrong lengths", () => {
    for (const bad of ["12345", "12345678901", "12a456", ""]) {
      expect(otpSchema.safeParse(bad).success, bad).toBe(false);
    }
  });
});

describe("verifyCodeSchema", () => {
  it("validates both fields together", () => {
    expect(verifyCodeSchema.safeParse({ email: "a@example.com", code: "123456" }).success).toBe(true);
    expect(verifyCodeSchema.safeParse({ email: "a@example.com" }).success).toBe(false);
  });
});
