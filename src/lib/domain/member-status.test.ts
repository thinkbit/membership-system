import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  assertTransition,
  canTransition,
  InvalidStatusTransitionError,
  isInGoodStanding,
  isMemberStatus,
  isTerminalStatus,
  MEMBER_STATUSES,
  MEMBER_STATUS_LABELS,
  nextStatuses,
  type MemberStatus,
} from "./member-status";

// The lifecycle as specified. Must equal membership.is_valid_status_transition in SQL.
const ALLOWED: ReadonlyArray<[MemberStatus, MemberStatus]> = [
  ["applied", "pending_payment"],
  ["applied", "rejected"],
  ["pending_payment", "active"],
  ["active", "grace"],
  ["active", "suspended"],
  ["active", "archived"],
  ["grace", "active"],
  ["grace", "lapsed"],
  ["lapsed", "active"],
  ["lapsed", "archived"],
  ["suspended", "active"],
  ["suspended", "archived"],
];

describe("member status transitions", () => {
  it.each(ALLOWED)("allows %s -> %s", (from, to) => {
    expect(canTransition(from, to)).toBe(true);
    expect(() => assertTransition(from, to)).not.toThrow();
  });

  it("rejects every pair not in the lifecycle (including staying in place)", () => {
    const allowed = new Set(ALLOWED.map(([f, t]) => `${f}>${t}`));
    for (const from of MEMBER_STATUSES) {
      for (const to of MEMBER_STATUSES) {
        expect(canTransition(from, to), `${from} -> ${to}`).toBe(allowed.has(`${from}>${to}`));
      }
    }
  });

  it("throws a typed error for invalid transitions", () => {
    expect(() => assertTransition("applied", "active")).toThrow(InvalidStatusTransitionError);
    expect(() => assertTransition("archived", "active")).toThrow(/archived -> active/);
  });

  it("lists next statuses", () => {
    expect(nextStatuses("grace")).toEqual(["active", "lapsed"]);
    expect(nextStatuses("rejected")).toEqual([]);
  });

  it("treats rejected and archived as terminal", () => {
    expect(MEMBER_STATUSES.filter(isTerminalStatus)).toEqual(["rejected", "archived"]);
  });
});

describe("database parity", () => {
  it("matches membership.is_valid_status_transition in the migration", () => {
    const sql = readFileSync(
      fileURLToPath(
        new URL("../../../supabase/migrations/20261207010000_data_foundation.sql", import.meta.url),
      ),
      "utf8",
    );
    const fn = sql.match(/function membership\.is_valid_status_transition[\s\S]*?\$\$;/);
    expect(fn).not.toBeNull();
    const sqlPairs = [...fn![0].matchAll(/'([a-z_]+)>([a-z_]+)'/g)].map(([, f, t]) => `${f}>${t}`);
    const tsPairs = MEMBER_STATUSES.flatMap((from) => nextStatuses(from).map((to) => `${from}>${to}`));
    expect(sqlPairs.sort()).toEqual(tsPairs.sort());
  });
});

describe("status helpers", () => {
  it("validates unknown values", () => {
    expect(isMemberStatus("active")).toBe(true);
    expect(isMemberStatus("expired")).toBe(false);
    expect(isMemberStatus(undefined)).toBe(false);
  });

  it("has a label for every status", () => {
    for (const status of MEMBER_STATUSES) expect(MEMBER_STATUS_LABELS[status]).toBeTruthy();
  });

  it("counts active and grace as good standing", () => {
    expect(MEMBER_STATUSES.filter(isInGoodStanding)).toEqual(["active", "grace"]);
  });
});
