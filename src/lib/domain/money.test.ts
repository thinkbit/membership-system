import { describe, expect, it } from "vitest";

import { centavosToPesos, formatPhp, parsePhp, pesosToCentavos } from "./money";

describe("formatPhp", () => {
  it.each([
    [0, "₱0.00"],
    [5, "₱0.05"],
    [50, "₱0.50"],
    [100, "₱1.00"],
    [123450, "₱1,234.50"],
    [100000000, "₱1,000,000.00"],
    [-5000, "-₱50.00"],
  ])("formats %i centavos as %s", (centavos, expected) => {
    expect(formatPhp(centavos)).toBe(expected);
  });

  it("rejects non-integer centavos", () => {
    expect(() => formatPhp(1.5)).toThrow(RangeError);
    expect(() => formatPhp(Number.NaN)).toThrow(RangeError);
  });
});

describe("pesos <-> centavos", () => {
  it("converts pesos to centavos without float drift", () => {
    expect(pesosToCentavos(1234.5)).toBe(123450);
    expect(pesosToCentavos(0.29)).toBe(29);
    expect(pesosToCentavos(19.99)).toBe(1999);
    expect(pesosToCentavos(-0)).toBe(0);
    expect(Object.is(pesosToCentavos(-0.001), 0)).toBe(true);
  });

  it("converts centavos to pesos", () => {
    expect(centavosToPesos(123450)).toBe(1234.5);
    expect(centavosToPesos(1)).toBe(0.01);
  });

  it("rejects invalid input", () => {
    expect(() => pesosToCentavos(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => centavosToPesos(0.5)).toThrow(RangeError);
  });
});

describe("parsePhp", () => {
  it.each([
    ["1234", 123400],
    ["1,234.50", 123450],
    ["₱1,234.5", 123450],
    [" PHP 99.99 ", 9999],
    ["0.05", 5],
    ["500", 50000],
  ])("parses %j as %i centavos", (input, expected) => {
    expect(parsePhp(input)).toBe(expected);
  });

  it.each(["", "abc", "-5", "1.234", "12,34", "1,2345.00", "1e3", "₱"])("rejects %j", (input) => {
    expect(parsePhp(input)).toBeNull();
  });
});
