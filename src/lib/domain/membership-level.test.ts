import { describe, expect, it } from "vitest";

import {
  canManageLevels,
  duesInputValue,
  duesSchema,
  formatLevelDues,
  findLevelWithName,
  formatMaxMembers,
  isLevelArchivedError,
  isLevelFull,
  isLevelFullError,
  isLevelNameTakenError,
  levelFullMessage,
  levelNameTakenMessage,
  maxBelowSeatsMessage,
  moveLevelId,
  parseLevelInput,
} from "./membership-level";
import { formatPhp, parsePhp } from "./money";

const valid = {
  name: "Regular",
  description: "Graduates of any batch.",
  dues: "1,500.50",
  period: "year",
  approval: "auto",
  maxMembers: "",
};

describe("peso-to-centavo parsing", () => {
  it("stores 1,500.50 as 150050 centavos and shows it as ₱1,500.50", () => {
    const centavos = parsePhp("1,500.50");
    expect(centavos).toBe(150050);
    expect(formatPhp(centavos!)).toBe("₱1,500.50");
  });

  it.each([
    ["0", 0],
    ["1500.5", 150050],
    ["₱1,500.50", 150050],
    ["  250  ", 25000],
    ["0.01", 1],
    ["10,000,000", 1_000_000_000],
  ])("dues %j -> %i centavos", (input, expected) => {
    expect(duesSchema.parse(input)).toBe(expected);
  });

  it.each([
    ["-1", "Dues cannot be negative."],
    ["-1,500.50", "Dues cannot be negative."],
    ["₱-5", "Dues cannot be negative."],
    ["1500.505", "Use at most two decimal places (centavos)."],
    ["1.999", "Use at most two decimal places (centavos)."],
    ["abc", "Enter a valid amount in pesos, like 1,500.50."],
    ["1e3", "Enter a valid amount in pesos, like 1,500.50."],
    ["12,34", "Enter a valid amount in pesos, like 1,500.50."],
    ["NaN", "Enter a valid amount in pesos, like 1,500.50."],
    ["", "Enter the dues in pesos (0 for a free level)."],
    ["10,000,000.01", "Dues must be at most ₱10,000,000.00."],
  ])("rejects dues %j", (input, message) => {
    const result = duesSchema.safeParse(input);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe(message);
  });
});

describe("parseLevelInput", () => {
  it("accepts a complete level and converts dues to centavos", () => {
    expect(parseLevelInput(valid)).toEqual({
      ok: true,
      data: {
        name: "Regular",
        description: "Graduates of any batch.",
        dues_centavos: 150050,
        period: "year",
        approval: "auto",
        max_members: null,
      },
    });
  });

  it("treats an empty or missing maximum as no limit", () => {
    expect(parseLevelInput({ ...valid, maxMembers: "  " })).toMatchObject({ ok: true, data: { max_members: null } });
    expect(parseLevelInput({ ...valid, maxMembers: undefined })).toMatchObject({ ok: true, data: { max_members: null } });
  });

  it.each([
    ["2", 2],
    [" 25 ", 25],
    ["1,000", 1000],
    ["100000", 100000],
  ])("accepts a maximum of %j", (maxMembers, expected) => {
    expect(parseLevelInput({ ...valid, maxMembers })).toMatchObject({ ok: true, data: { max_members: expected } });
  });

  it.each([
    ["0", "The maximum must be at least 1. Leave it empty for no limit."],
    ["-3", "The maximum must be at least 1. Leave it empty for no limit."],
    ["2.5", "Enter a whole number of members."],
    ["ten", "Enter a whole number, or leave it empty for no limit."],
    ["100001", "The maximum must be at most 100,000."],
  ])("rejects a maximum of %j with a field message", (maxMembers, message) => {
    expect(parseLevelInput({ ...valid, maxMembers })).toEqual({ ok: false, errors: { maxMembers: message } });
  });

  it("trims the name, collapses spaces and turns an empty description into null", () => {
    const result = parseLevelInput({ ...valid, name: "  Young   Alumni ", description: "   " });
    expect(result.ok && result.data.name).toBe("Young Alumni");
    expect(result.ok && result.data.description).toBeNull();
  });

  it.each(["year", "month", "lifetime"])("accepts period %s", (period) => {
    expect(parseLevelInput({ ...valid, period }).ok).toBe(true);
  });

  it.each(["auto", "review"])("accepts approval %s", (approval) => {
    expect(parseLevelInput({ ...valid, approval }).ok).toBe(true);
  });

  it("returns a field error for each invalid field", () => {
    const result = parseLevelInput({
      name: "   ",
      description: "x".repeat(501),
      dues: "-5",
      period: "weekly",
      approval: "maybe",
      maxMembers: "0",
    });
    expect(result).toEqual({
      ok: false,
      errors: {
        name: "Enter the level name.",
        description: "The description must be at most 500 characters.",
        dues: "Dues cannot be negative.",
        period: "Choose how often members pay: every year, every month or once.",
        approval: "Choose whether applicants join right away or an officer reviews each application.",
        maxMembers: "The maximum must be at least 1. Leave it empty for no limit.",
      },
    });
  });

  it("rejects an empty name with a field message", () => {
    expect(parseLevelInput({ ...valid, name: "" })).toEqual({ ok: false, errors: { name: "Enter the level name." } });
  });

  it("rejects a name longer than 100 characters", () => {
    const result = parseLevelInput({ ...valid, name: "a".repeat(101) });
    expect(result).toEqual({ ok: false, errors: { name: "The name must be at most 100 characters." } });
  });

  it("accepts a name of exactly 100 characters", () => {
    expect(parseLevelInput({ ...valid, name: "a".repeat(100) }).ok).toBe(true);
  });

  it("rejects dues with more than two decimals or that are not a number", () => {
    expect(parseLevelInput({ ...valid, dues: "1.234" })).toEqual({
      ok: false,
      errors: { dues: "Use at most two decimal places (centavos)." },
    });
    expect(parseLevelInput({ ...valid, dues: "one thousand" })).toEqual({
      ok: false,
      errors: { dues: "Enter a valid amount in pesos, like 1,500.50." },
    });
  });

  it("rejects missing fields", () => {
    const result = parseLevelInput({});
    expect(result.ok).toBe(false);
    if (!result.ok) expect(Object.keys(result.errors).sort()).toEqual(["approval", "dues", "name", "period"]);
  });
});

describe("display helpers", () => {
  it("formats dues with their billing period", () => {
    expect(formatLevelDues(150050, "year")).toBe("₱1,500.50 / year");
    expect(formatLevelDues(15000, "month")).toBe("₱150.00 / month");
    expect(formatLevelDues(500000, "lifetime")).toBe("₱5,000.00 one-time");
    expect(formatLevelDues(0, "year")).toBe("₱0.00 (free)");
  });

  it("round-trips the edit input value", () => {
    expect(duesInputValue(150050)).toBe("1,500.50");
    expect(duesSchema.parse(duesInputValue(150050))).toBe(150050);
  });
});

describe("canManageLevels", () => {
  it.each([
    ["owner", true],
    ["admin", true],
    ["treasurer", false],
    ["member", false],
    ["platform_admin", false],
    [null, false],
  ])("%s -> %s", (access, expected) => {
    expect(canManageLevels(access)).toBe(expected);
  });
});

describe("duplicate names", () => {
  const levels = [
    { id: "1", name: "Regular", active: true },
    { id: "2", name: "Young Alumni", active: false },
  ];

  it("finds a level with the same name, ignoring case and extra spaces", () => {
    expect(findLevelWithName(levels, "  regular ")?.id).toBe("1");
    expect(findLevelWithName(levels, "young   ALUMNI")?.id).toBe("2");
    expect(findLevelWithName(levels, "Lifetime")).toBeNull();
  });

  it("skips the level being edited", () => {
    expect(findLevelWithName(levels, "Regular", "1")).toBeNull();
    expect(findLevelWithName(levels, "Regular", "2")?.id).toBe("1");
  });

  it("explains whether the name belongs to an archived level", () => {
    expect(levelNameTakenMessage(levels[0])).toBe('A level named "Regular" already exists in this organization.');
    expect(levelNameTakenMessage(levels[1])).toBe(
      'An archived level is named "Young Alumni". Restore it or choose another name.',
    );
  });
});

describe("member limit", () => {
  it("names the limit in the full-level message (same wording as the DB trigger)", () => {
    expect(levelFullMessage("Board Seat", 2)).toBe('The level "Board Seat" is full: it allows at most 2 members.');
    expect(levelFullMessage("Solo", 1)).toBe('The level "Solo" is full: it allows at most 1 member.');
  });

  it("is full once every seat is taken, never without a limit", () => {
    expect(isLevelFull(2, 1)).toBe(false);
    expect(isLevelFull(2, 2)).toBe(true);
    expect(isLevelFull(null, 500)).toBe(false);
  });

  it("formats the maximum", () => {
    expect(formatMaxMembers(null)).toBe("No limit");
    expect(formatMaxMembers(1)).toBe("Up to 1 member");
    expect(formatMaxMembers(1500)).toBe("Up to 1,500 members");
  });

  it("explains a maximum below the seats already taken", () => {
    expect(maxBelowSeatsMessage(3)).toBe("3 members already hold this level. Enter at least 3, or leave it empty for no limit.");
    expect(maxBelowSeatsMessage(1)).toBe("1 member already holds this level. Enter at least 1, or leave it empty for no limit.");
  });
});

describe("moveLevelId", () => {
  const ids = ["a", "b", "c"];

  it("swaps with the neighbour", () => {
    expect(moveLevelId(ids, "b", "up")).toEqual(["b", "a", "c"]);
    expect(moveLevelId(ids, "b", "down")).toEqual(["a", "c", "b"]);
    expect(ids).toEqual(["a", "b", "c"]);
  });

  it("returns null at the ends or for an unknown id", () => {
    expect(moveLevelId(ids, "a", "up")).toBeNull();
    expect(moveLevelId(ids, "c", "down")).toBeNull();
    expect(moveLevelId(ids, "z", "up")).toBeNull();
  });
});

describe("database errors", () => {
  it("recognizes duplicate names, full levels and archived levels", () => {
    expect(isLevelNameTakenError({ code: "23505" })).toBe(true);
    expect(isLevelNameTakenError({ code: "23503" })).toBe(false);
    expect(isLevelFullError({ code: "ML001" })).toBe(true);
    expect(isLevelFullError(null)).toBe(false);
    expect(isLevelArchivedError({ code: "ML002" })).toBe(true);
    expect(isLevelArchivedError({ code: "ML001" })).toBe(false);
  });
});
