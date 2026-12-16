import { describe, expect, it } from "vitest";

import {
  applyMemberListQuery,
  canViewMembers,
  DEFAULT_MEMBER_LIST_PARAMS,
  formatMemberDate,
  memberListHref,
  memberPageRange,
  memberRangeLabel,
  memberSearchFilter,
  memberTotalPages,
  nextSortChange,
  normalizeMemberSearch,
  parseMemberListParams,
  sortHeaderDescription,
  type MemberListParams,
  type MemberQueryBuilder,
} from "./member-list";

const ORG = "a0000000-0000-4000-8000-000000000001";
const LEVEL = "c0000000-0000-4000-8000-000000000011";

type Call = [method: string, ...args: unknown[]];

/** Records every builder call so tests can assert the exact query sent to Supabase. */
class Recorder implements MemberQueryBuilder<Recorder> {
  calls: Call[] = [];
  eq(column: string, value: string) {
    this.calls.push(["eq", column, value]);
    return this;
  }
  or(filters: string) {
    this.calls.push(["or", filters]);
    return this;
  }
  order(column: string, options: { ascending: boolean; nullsFirst?: boolean }) {
    this.calls.push(["order", column, options]);
    return this;
  }
  range(from: number, to: number) {
    this.calls.push(["range", from, to]);
    return this;
  }
  of(method: string) {
    return this.calls.filter(([m]) => m === method);
  }
}

const params = (overrides: Partial<MemberListParams> = {}): MemberListParams => ({
  ...DEFAULT_MEMBER_LIST_PARAMS,
  ...overrides,
});

describe("who sees the members table", () => {
  it.each(["owner", "admin", "treasurer", "platform_admin"])("%s can view members", (access) => {
    expect(canViewMembers(access)).toBe(true);
  });

  it.each(["member", "", null, undefined, "Owner"])("%s cannot", (access) => {
    expect(canViewMembers(access)).toBe(false);
  });
});

describe("parseMemberListParams (server-side validation of the URL)", () => {
  it("uses defaults when nothing is given", () => {
    expect(parseMemberListParams({})).toEqual(DEFAULT_MEMBER_LIST_PARAMS);
  });

  it("accepts valid search, filters, sort and page", () => {
    expect(
      parseMemberListParams({ q: "  ana  sample ", status: "grace", level: LEVEL, sort: "expires_on", dir: "desc", page: "3" }),
    ).toEqual({ q: "ana sample", status: "grace", levelId: LEVEL, sort: "expires_on", dir: "desc", page: 3 });
  });

  it.each([
    ["unknown status", { status: "deleted" }, { status: null }],
    ["level that is not a uuid", { level: "1 or 1=1" }, { levelId: null }],
    ["unknown sort column", { sort: "email; drop table" }, { sort: "name" }],
    ["unknown direction", { dir: "sideways" }, { dir: "asc" }],
    ["page 0", { page: "0" }, { page: 1 }],
    ["negative page", { page: "-4" }, { page: 1 }],
    ["fractional page", { page: "2.5" }, { page: 1 }],
    ["non-numeric page", { page: "abc" }, { page: 1 }],
    ["absurd page", { page: "99999999" }, { page: 1 }],
  ])("falls back to the default for %s", (_label, input, expected) => {
    expect(parseMemberListParams(input)).toEqual({ ...DEFAULT_MEMBER_LIST_PARAMS, ...expected });
  });

  it("takes the first value of a repeated param", () => {
    expect(parseMemberListParams({ status: ["active", "lapsed"], page: ["2", "9"] })).toMatchObject({
      status: "active",
      page: 2,
    });
  });
});

describe("normalizeMemberSearch", () => {
  it.each([
    ["Ana Sample", "Ana Sample"],
    ["  ana   sample  ", "ana sample"],
    ["ana.sample.1@example.com", "ana.sample.1@example.com"],
    ["SAA-00012", "SAA-00012"],
    ["Peña O'Brien-Cruz", "Peña O'Brien-Cruz"],
    ["first+tag@example.com", "first+tag@example.com"],
  ])("keeps %j as %j", (input, expected) => {
    expect(normalizeMemberSearch(input)).toBe(expected);
  });

  it.each([
    ["100%", "100"],
    ["a_b", "a b"],
    ["ana*", "ana"],
    ['x",id.eq.1', "x id.eq.1"],
    ["(ana),(ben)", "ana ben"],
    ["back\\slash", "back slash"],
  ])("strips wildcard and filter syntax from %j", (input, expected) => {
    expect(normalizeMemberSearch(input)).toBe(expected);
  });

  it("returns an empty string for blank or non-string input", () => {
    expect(normalizeMemberSearch("   ")).toBe("");
    expect(normalizeMemberSearch("%%%")).toBe("");
    expect(normalizeMemberSearch(undefined)).toBe("");
    expect(normalizeMemberSearch(42)).toBe("");
  });

  it("caps the length at 100 characters", () => {
    expect(normalizeMemberSearch("a".repeat(500))).toHaveLength(100);
  });
});

describe("memberSearchFilter", () => {
  it("matches name, email or member number, case-insensitively and anywhere in the value", () => {
    expect(memberSearchFilter("sample")).toBe(
      'full_name.ilike."%sample%",email.ilike."%sample%",member_no.ilike."%sample%"',
    );
  });

  it("keeps a member number and an email literal inside quotes", () => {
    expect(memberSearchFilter("SAA-00012")).toContain('member_no.ilike."%SAA-00012%"');
    expect(memberSearchFilter("ana.sample@example.com")).toContain('email.ilike."%ana.sample@example.com%"');
  });

  it("returns null when there is nothing to search for", () => {
    expect(memberSearchFilter("")).toBeNull();
    expect(memberSearchFilter(" %_* ")).toBeNull();
  });

  it("never lets input add another filter or a wildcard", () => {
    const filter = memberSearchFilter('a",status.eq.active,full_name.ilike."%')!;
    expect(filter.split(",")).toHaveLength(3);
    expect(filter).not.toMatch(/%[^"]*%[^"]*%/);
    expect(filter.match(/"/g)).toHaveLength(6);
  });
});

describe("applyMemberListQuery", () => {
  it("always scopes to the org first, then sorts by name and pages 25 rows", () => {
    const q = applyMemberListQuery(new Recorder(), ORG, params());
    expect(q.calls[0]).toEqual(["eq", "org_id", ORG]);
    expect(q.of("or")).toHaveLength(0);
    expect(q.of("order")).toEqual([
      ["order", "full_name", { ascending: true, nullsFirst: false }],
      ["order", "id", { ascending: true }],
    ]);
    expect(q.of("range")).toEqual([["range", 0, 24]]);
  });

  it("filters by status and level", () => {
    const q = applyMemberListQuery(new Recorder(), ORG, params({ status: "lapsed", levelId: LEVEL }));
    expect(q.of("eq")).toEqual([
      ["eq", "org_id", ORG],
      ["eq", "status", "lapsed"],
      ["eq", "level_id", LEVEL],
    ]);
  });

  it("combines search with filters (AND), searching name, email and member number (OR)", () => {
    const q = applyMemberListQuery(new Recorder(), ORG, params({ q: "ana", status: "active" }));
    expect(q.of("eq")).toContainEqual(["eq", "status", "active"]);
    expect(q.of("or")).toEqual([["or", memberSearchFilter("ana")]]);
  });

  it("sorts by member number descending with blanks last, then name and id", () => {
    const q = applyMemberListQuery(new Recorder(), ORG, params({ sort: "member_no", dir: "desc" }));
    expect(q.of("order")).toEqual([
      ["order", "member_no", { ascending: false, nullsFirst: false }],
      ["order", "full_name", { ascending: true }],
      ["order", "id", { ascending: true }],
    ]);
  });

  it("sorts by expiry date ascending with no-expiry members last", () => {
    const q = applyMemberListQuery(new Recorder(), ORG, params({ sort: "expires_on" }));
    expect(q.of("order")[0]).toEqual(["order", "expires_on", { ascending: true, nullsFirst: false }]);
  });

  it("pages by offset", () => {
    expect(applyMemberListQuery(new Recorder(), ORG, params({ page: 3 })).of("range")).toEqual([["range", 50, 74]]);
    expect(applyMemberListQuery(new Recorder(), ORG, params({ page: 2 }), 10).of("range")).toEqual([["range", 10, 19]]);
  });
});

describe("pagination helpers", () => {
  it("computes ranges and total pages", () => {
    expect(memberPageRange(1)).toEqual({ from: 0, to: 24 });
    expect(memberPageRange(0)).toEqual({ from: 0, to: 24 });
    expect(memberTotalPages(0)).toBe(1);
    expect(memberTotalPages(25)).toBe(1);
    expect(memberTotalPages(26)).toBe(2);
    expect(memberTotalPages(1200)).toBe(48);
  });

  it("labels the visible range and the total count", () => {
    expect(memberRangeLabel(1, 1235)).toBe("Showing 1–25 of 1,235 members");
    expect(memberRangeLabel(50, 1235)).toBe("Showing 1,226–1,235 of 1,235 members");
    expect(memberRangeLabel(1, 1)).toBe("Showing 1–1 of 1 member");
    expect(memberRangeLabel(1, 0)).toBe("No members match");
  });
});

describe("table links", () => {
  const base = "/o/sample-alumni/members";

  it("omits default values", () => {
    expect(memberListHref(base, params())).toBe(base);
  });

  it("keeps search and filters when paging", () => {
    expect(memberListHref(base, params({ q: "ana", status: "active" }), { page: 2 })).toBe(
      `${base}?q=ana&status=active&page=2`,
    );
  });

  it("resets to page 1 when the sort changes", () => {
    const current = params({ page: 4, levelId: LEVEL });
    expect(memberListHref(base, current, nextSortChange(current, "expires_on"))).toBe(
      `${base}?level=${LEVEL}&sort=expires_on`,
    );
  });

  it("flips the direction when the active column is clicked again", () => {
    expect(nextSortChange(params(), "name")).toEqual({ sort: "name", dir: "desc" });
    expect(nextSortChange(params({ sort: "name", dir: "desc" }), "name")).toEqual({ sort: "name", dir: "asc" });
    expect(nextSortChange(params({ sort: "name", dir: "desc" }), "member_no")).toEqual({
      sort: "member_no",
      dir: "asc",
    });
  });

  it("round-trips through parseMemberListParams", () => {
    const original = params({ q: "ana s", status: "grace", levelId: LEVEL, sort: "member_no", dir: "desc", page: 7 });
    const qs = memberListHref(base, original).split("?")[1];
    expect(parseMemberListParams(Object.fromEntries(new URLSearchParams(qs)))).toEqual(original);
  });
});

describe("formatMemberDate", () => {
  it("formats a date column without shifting the day", () => {
    expect(formatMemberDate("2027-01-01")).toMatch(/1 Jan 2027|Jan 1, 2027/);
    expect(formatMemberDate("2026-12-31")).toMatch(/31 Dec 2026|Dec 31, 2026/);
  });

  it("shows a dash for missing or malformed dates", () => {
    expect(formatMemberDate(null)).toBe("—");
    expect(formatMemberDate("not a date")).toBe("—");
  });
});

describe("sortHeaderDescription (MEM-05-4)", () => {
  const base = parseMemberListParams({});

  it("says how the sorted column is ordered and what activating it does", () => {
    expect(sortHeaderDescription(base, "name")).toBe(", sorted A to Z. Activate to sort Z to A.");
    expect(sortHeaderDescription({ ...base, dir: "desc" }, "name")).toBe(", sorted Z to A. Activate to sort A to Z.");
    expect(sortHeaderDescription({ ...base, sort: "expires_on" }, "expires_on")).toBe(
      ", sorted earliest first. Activate to sort latest first.",
    );
    expect(sortHeaderDescription({ ...base, sort: "member_no", dir: "desc" }, "member_no")).toBe(
      ", sorted highest first. Activate to sort lowest first.",
    );
  });

  it("says a column is not sorted and that it sorts ascending first", () => {
    expect(sortHeaderDescription(base, "member_no")).toBe(", not sorted. Activate to sort lowest first.");
    expect(sortHeaderDescription(base, "expires_on")).toBe(", not sorted. Activate to sort earliest first.");
  });
});
