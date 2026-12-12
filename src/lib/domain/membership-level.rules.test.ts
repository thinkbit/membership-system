import { describe, expect, it } from "vitest";

import { duesSchema, LEVEL_PERIODS, moveLevelId, parseLevelInput } from "./membership-level";

/*
 * MEM-03-3: edge cases of the level rules that a crafted request (not the form) can send.
 * The basic cases live in membership-level.test.ts.
 */

const valid = {
  name: "Gold",
  description: "",
  dues: "1,200.00",
  period: "year",
  approval: "review",
  maxMembers: "",
};

function fieldErrors(input: Record<string, unknown>) {
  const result = parseLevelInput(input);
  return result.ok ? {} : result.errors;
}

describe("name", () => {
  it("collapses tabs and new lines into single spaces", () => {
    const result = parseLevelInput({ ...valid, name: "\tGold\n\n Plus  " });
    expect(result.ok && result.data.name).toBe("Gold Plus");
  });

  it("measures the length after trimming, like the DB check", () => {
    expect(parseLevelInput({ ...valid, name: `  ${"a".repeat(100)}  ` }).ok).toBe(true);
    expect(fieldErrors({ ...valid, name: "a".repeat(50) + "     " + "a".repeat(50) })).toEqual({
      name: "The name must be at most 100 characters.",
    });
  });

  it.each([[123], [null], [["Gold"]], [{ toString: () => "Gold" }]])("rejects a name that is not text: %j", (name) => {
    expect(fieldErrors({ ...valid, name })).toHaveProperty("name");
  });
});

describe("dues", () => {
  it("stores ₱1,200.00 as 120000 centavos, whatever the peso prefix", () => {
    for (const dues of ["1,200.00", "1200", "₱1,200.00", "PHP 1,200", "P1200.0"]) {
      expect(duesSchema.parse(dues)).toBe(120000);
    }
  });

  it("accepts one or two decimals and stores whole centavos", () => {
    expect(duesSchema.parse("0.5")).toBe(50);
    expect(duesSchema.parse("0.05")).toBe(5);
  });

  it.each(["0.001", "1,200.005", "1.2.3", "1,20.00", "−5", "- 5", "PHP -1", "Infinity", "0x10", " "])(
    "rejects %j",
    (dues) => {
      expect(fieldErrors({ ...valid, dues })).toHaveProperty("dues");
    },
  );

  it("rejects dues sent as a number instead of form text (a JSON-crafted request)", () => {
    expect(fieldErrors({ ...valid, dues: 1200 })).toHaveProperty("dues");
    expect(fieldErrors({ ...valid, dues: -1 })).toHaveProperty("dues");
    expect(fieldErrors({ ...valid, dues: 12.345 })).toHaveProperty("dues");
  });
});

describe("period and approval", () => {
  it("only accepts the exact lowercase values the DB allows", () => {
    expect(LEVEL_PERIODS).toEqual(["year", "month", "lifetime"]);
    for (const period of ["Year", "YEAR", " year", "annual", "", "week"]) {
      expect(fieldErrors({ ...valid, period })).toHaveProperty("period");
    }
    for (const approval of ["Auto", "manual", "", "true"]) {
      expect(fieldErrors({ ...valid, approval })).toHaveProperty("approval");
    }
  });
});

describe("maximum members", () => {
  it.each([
    ["1,000", 1000],
    ["100,000", 100000],
    ["7", 7],
  ])("accepts %j", (maxMembers, expected) => {
    expect(parseLevelInput({ ...valid, maxMembers })).toMatchObject({ ok: true, data: { max_members: expected } });
  });

  // Fix: commas were stripped before checking, so "1,0,0" was saved as a limit of 100.
  it.each(["1,0,0", "1,00", ",5", "5,", "10,0000"])("rejects misplaced commas in %j", (maxMembers) => {
    expect(fieldErrors({ ...valid, maxMembers })).toEqual({
      maxMembers: "Enter a whole number, or leave it empty for no limit.",
    });
  });

  it.each(["1e3", "0x10", "+5", "five"])("rejects %j", (maxMembers) => {
    expect(fieldErrors({ ...valid, maxMembers })).toHaveProperty("maxMembers");
  });

  it("rejects a maximum sent as a number instead of form text", () => {
    expect(fieldErrors({ ...valid, maxMembers: 5 })).toHaveProperty("maxMembers");
  });
});

describe("level ordering", () => {
  it("moves the last level to the top one step at a time", () => {
    let order: string[] = ["regular", "student", "gold"];
    order = moveLevelId(order, "gold", "up")!;
    expect(order).toEqual(["regular", "gold", "student"]);
    order = moveLevelId(order, "gold", "up")!;
    expect(order).toEqual(["gold", "regular", "student"]);
    expect(moveLevelId(order, "gold", "up")).toBeNull();
  });

  it("keeps every id exactly once", () => {
    const order = ["a", "b", "c", "d"];
    const moved = moveLevelId(order, "c", "down")!;
    expect([...moved].sort()).toEqual([...order].sort());
    expect(new Set(moved).size).toBe(order.length);
  });

  it("cannot move the only level", () => {
    expect(moveLevelId(["solo"], "solo", "up")).toBeNull();
    expect(moveLevelId(["solo"], "solo", "down")).toBeNull();
    expect(moveLevelId([], "solo", "down")).toBeNull();
  });
});
