import { describe, expect, it } from "vitest";

import { CSV_BOM, parseCsv } from "./csv";
import { exportFileName, membersToCsv } from "./member-export";
import { buildStatusTimeline, actorLabel } from "./member-history";

const LEVEL = "c0000000-0000-4000-8000-000000000011";

describe("membersToCsv", () => {
  it("writes a BOM, the header and one escaped row per member", () => {
    const csv = membersToCsv(
      [
        {
          member_no: "SAA-00001",
          full_name: "=HYPERLINK(\"http://bad.example\")",
          email: "@evil@example.com",
          level_id: LEVEL,
          status: "grace",
          batch: "+2010",
          joined_on: "2026-01-01",
          expires_on: null,
        },
      ],
      new Map([[LEVEL, "Regular"]]),
    );
    expect(csv.startsWith(CSV_BOM)).toBe(true);
    const parsed = parseCsv(csv);
    expect(parsed).toEqual({
      ok: true,
      rows: [
        ["Member no.", "Name", "Email", "Level", "Status", "Batch", "Joined", "Expires"],
        ["SAA-00001", "'=HYPERLINK(\"http://bad.example\")", "'@evil@example.com", "Regular", "Grace period", "'+2010", "2026-01-01", ""],
      ],
    });
  });

  it("has only the header for no members", () => {
    expect(membersToCsv([], new Map())).toBe(`${CSV_BOM}Member no.,Name,Email,Level,Status,Batch,Joined,Expires\r\n`);
  });
});

describe("exportFileName", () => {
  it("uses the Manila date and a safe slug", () => {
    expect(exportFileName("sample-alumni", new Date("2026-12-15T17:00:00Z"))).toBe("members-sample-alumni-2026-12-16.csv");
    expect(exportFileName('bad"/name', new Date("2026-01-01T00:00:00Z"))).toBe("members-badname-2026-01-01.csv");
  });
});

describe("status timeline", () => {
  const profiles = new Map([["u1", { id: "u1", display_name: "Owner Sample", email: "owner@example.com" }]]);

  it("names the actor, the system, or a former officer", () => {
    expect(actorLabel("u1", profiles)).toBe("Owner Sample");
    expect(actorLabel(null, profiles)).toBe("System (automatic)");
    expect(actorLabel("gone", profiles)).toBe("A former officer");
    expect(actorLabel("u2", new Map([["u2", { id: "u2", display_name: " ", email: "t@example.com" }]]))).toBe("t@example.com");
  });

  it("sorts newest first and keeps the creation row last on equal times", () => {
    const at = "2026-12-01T00:00:00+00:00";
    const entries = buildStatusTimeline(
      [
        { id: "a", from_status: null, to_status: "applied", reason: null, changed_by: null, changed_at: at },
        { id: "b", from_status: "applied", to_status: "pending_payment", reason: "ok", changed_by: "u1", changed_at: at },
        { id: "c", from_status: "pending_payment", to_status: "active", reason: "paid", changed_by: "u1", changed_at: "2026-12-05T00:00:00+00:00" },
      ],
      profiles,
    );
    expect(entries.map((e) => e.id)).toEqual(["c", "b", "a"]);
    expect(entries[0].actor).toBe("Owner Sample");
  });
});
