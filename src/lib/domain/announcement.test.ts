import { describe, expect, it } from "vitest";

import {
  countSegment,
  describeSegment,
  EMPTY_SEGMENT,
  matchesSegment,
  parseAnnouncementInput,
  recipientLabel,
  segmentFromJson,
  segmentStatuses,
  segmentToJson,
  type SegmentMember,
} from "./announcement";

// MEM-09-2: the segment filter behind the recipient count. The same cases run in SQL against
// membership.segment_member_ids() (supabase/tests/communications_announcements.test.sql).

const GOLD = "c0000000-0000-4000-8000-0000000000a1";
const SILVER = "c0000000-0000-4000-8000-0000000000a2";

const MEMBERS: SegmentMember[] = [
  { status: "active", levelId: GOLD, batch: "2010" },
  { status: "active", levelId: GOLD, batch: " 2010 " },
  { status: "active", levelId: GOLD, batch: "2011" },
  { status: "grace", levelId: GOLD, batch: null },
  { status: "lapsed", levelId: SILVER, batch: "2010" },
  { status: "active", levelId: SILVER, batch: "Batch A" },
  { status: "rejected", levelId: GOLD, batch: "2010" },
  { status: "archived", levelId: GOLD, batch: "2010" },
];

describe("matchesSegment / countSegment", () => {
  it("counts every current member (not rejected or archived) for an empty segment", () => {
    expect(countSegment(MEMBERS, EMPTY_SEGMENT)).toBe(6);
  });

  it("filters by level", () => {
    expect(countSegment(MEMBERS, { ...EMPTY_SEGMENT, levelIds: [GOLD] })).toBe(4);
    expect(countSegment(MEMBERS, { ...EMPTY_SEGMENT, levelIds: [GOLD, SILVER] })).toBe(6);
  });

  it("filters by status", () => {
    expect(countSegment(MEMBERS, { ...EMPTY_SEGMENT, statuses: ["active"] })).toBe(4);
    expect(countSegment(MEMBERS, { ...EMPTY_SEGMENT, statuses: ["grace", "lapsed"] })).toBe(2);
  });

  it("filters by batch, trimmed and case-insensitive", () => {
    expect(countSegment(MEMBERS, { ...EMPTY_SEGMENT, batch: "2010" })).toBe(3);
    expect(countSegment(MEMBERS, { ...EMPTY_SEGMENT, batch: " batch a " })).toBe(1);
    expect(countSegment(MEMBERS, { ...EMPTY_SEGMENT, batch: "   " })).toBe(6);
  });

  it("trims tabs and line breaks in batches too (same as segment_member_ids() since MEM-09-3)", () => {
    const tabbed: SegmentMember[] = [
      { status: "active", levelId: GOLD, batch: "1999\t" },
      { status: "active", levelId: GOLD, batch: "1999\n" },
      { status: "active", levelId: GOLD, batch: " 1999 " },
    ];
    expect(countSegment(tabbed, { ...EMPTY_SEGMENT, batch: "1999" })).toBe(3);
    expect(countSegment(tabbed, { ...EMPTY_SEGMENT, batch: "\t1999\n" })).toBe(3);
  });

  it("combines level, status and batch", () => {
    expect(countSegment(MEMBERS, { levelIds: [GOLD], statuses: ["active"], batch: "2010" })).toBe(2);
    expect(matchesSegment(MEMBERS[4], { levelIds: [GOLD], statuses: ["lapsed"], batch: "2010" })).toBe(false);
  });

  it("gives 0 when nothing matches (Send is disabled)", () => {
    expect(countSegment(MEMBERS, { levelIds: [SILVER], statuses: ["grace"], batch: null })).toBe(0);
    expect(countSegment([], EMPTY_SEGMENT)).toBe(0);
  });

  it("includes rejected or archived members only when asked for explicitly", () => {
    expect(segmentStatuses(EMPTY_SEGMENT)).not.toContain("rejected");
    expect(countSegment(MEMBERS, { ...EMPTY_SEGMENT, statuses: ["archived"] })).toBe(1);
  });
});

describe("segment JSON", () => {
  it("round-trips through the database format", () => {
    const segment = { levelIds: [GOLD], statuses: ["active" as const], batch: "2010" };
    expect(segmentToJson(segment)).toEqual({ level_ids: [GOLD], statuses: ["active"], batch: "2010" });
    expect(segmentFromJson(segmentToJson(segment))).toEqual(segment);
  });

  it("drops anything unexpected", () => {
    expect(segmentFromJson({ level_ids: ["x", GOLD, 5], statuses: ["active", "nope"], batch: "  " })).toEqual({
      levelIds: [GOLD],
      statuses: ["active"],
      batch: null,
    });
    expect(segmentFromJson(null)).toEqual(EMPTY_SEGMENT);
    expect(segmentFromJson({ batch: "2010" })).toEqual({ levelIds: [], statuses: [], batch: "2010" }); // old format
  });

  it("describes a segment in words", () => {
    const names = new Map([
      [GOLD, "Gold"],
      [SILVER, "Silver"],
    ]);
    expect(describeSegment(EMPTY_SEGMENT, names)).toBe("All current members");
    expect(describeSegment({ levelIds: [GOLD, SILVER], statuses: ["active"], batch: "2010" }, names)).toBe(
      "Levels: Gold, Silver · Status: Active · Batch: 2010",
    );
    expect(describeSegment({ levelIds: ["c0000000-0000-4000-8000-0000000000ff"], statuses: [], batch: null }, names)).toBe(
      "Level: Unknown level",
    );
  });

  it("labels recipient counts", () => {
    expect(recipientLabel(0)).toBe("No members");
    expect(recipientLabel(1)).toBe("1 member");
    expect(recipientLabel(1500)).toBe("1,500 members");
  });
});

describe("parseAnnouncementInput", () => {
  const valid = { subject: " Reunion ", body: "Hi {{name}},\r\nSee you!", levelIds: [GOLD, GOLD], statuses: ["grace", "active"], batch: " 2010 " };

  it("trims, removes repeats and keeps statuses in lifecycle order", () => {
    expect(parseAnnouncementInput(valid)).toEqual({
      ok: true,
      data: { subject: "Reunion", body: "Hi {{name}},\nSee you!", segment: { levelIds: [GOLD], statuses: ["active", "grace"], batch: "2010" } },
    });
  });

  it("refuses unknown merge fields, bad level ids and statuses", () => {
    const result = parseAnnouncementInput({ ...valid, body: "{{tin}}", levelIds: ["not-a-uuid"], statuses: ["rejected"] });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.levelIds).toBe("Choose levels from the list.");
      expect(result.errors.statuses).toBe("Choose statuses from the list.");
    }
    const unknown = parseAnnouncementInput({ ...valid, body: "{{tin}}" });
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.errors.body).toContain("Unknown merge field {{tin}}");
  });

  it("requires a subject and text, and treats non-arrays as no filter", () => {
    const result = parseAnnouncementInput({ subject: "", body: "", levelIds: "x", statuses: null, batch: 7 });
    expect(result).toEqual({ ok: false, errors: { subject: "Enter a subject.", body: "Enter the announcement text." } });
  });
});
