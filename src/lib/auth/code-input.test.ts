import { describe, expect, it } from "vitest";

import { formatSetupKey, normalizeCodeInput } from "./code-input";

describe("normalizeCodeInput", () => {
  it("keeps only digits from a pasted code", () => {
    expect(normalizeCodeInput("123 456", 6)).toBe("123456");
    expect(normalizeCodeInput("123-456", 6)).toBe("123456");
    expect(normalizeCodeInput(" Your code: 123456\n", 6)).toBe("123456");
  });

  it("cuts the value to the maximum length", () => {
    expect(normalizeCodeInput("1234567890", 6)).toBe("123456");
    expect(normalizeCodeInput("12", 6)).toBe("12");
    expect(normalizeCodeInput("123", 0)).toBe("");
  });

  it("returns an empty string when there are no digits", () => {
    expect(normalizeCodeInput("abc", 6)).toBe("");
  });
});

describe("formatSetupKey", () => {
  it("groups the key in fours", () => {
    expect(formatSetupKey("JBSWY3DPEHPK3PXP")).toBe("JBSW Y3DP EHPK 3PXP");
    expect(formatSetupKey("JBSWY3DPE")).toBe("JBSW Y3DP E");
    expect(formatSetupKey("ABCD")).toBe("ABCD");
  });

  it("ignores spaces already in the key", () => {
    expect(formatSetupKey("JBSW Y3DP")).toBe("JBSW Y3DP");
  });
});
