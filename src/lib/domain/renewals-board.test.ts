import { describe, expect, it } from "vitest";

import {
  boardAudience,
  boardReminderButtonLabel,
  boardReminderErrorMessage,
  boardReminderQueuedMessage,
  boardReminderSubject,
  boardReminderText,
  boardSegment,
  boardSegmentSchema,
  buildBoardLists,
  canSendBoardReminders,
  canViewRenewalsBoard,
  manilaDateOf,
  openAmountCentavos,
  type BoardCandidate,
  type BoardRow,
} from "./renewals-board";

/*
 * MEM-07-5 renewals board: the list rules (same cases as supabase/tests/renewals_board.test.sql),
 * open amounts, button and message wording, the reminder email, and who may see / send.
 * "Today" is Manila day 2031-03-15.
 */
const TODAY = "2031-03-15";

const candidate = (over: Partial<BoardCandidate>): BoardCandidate => ({
  status: "active",
  expires_on: "2031-03-20",
  levelPeriod: "year",
  lapsedAt: null,
  ...over,
});

describe("boardSegment: due in the next 30 days", () => {
  it("includes a member expiring today", () => {
    expect(boardSegment(candidate({ expires_on: TODAY }), TODAY)).toBe("due");
  });
  it("includes a member expiring in 30 days, not in 31", () => {
    expect(boardSegment(candidate({ expires_on: "2031-04-14", levelPeriod: "month" }), TODAY)).toBe("due");
    expect(boardSegment(candidate({ expires_on: "2031-04-15" }), TODAY)).toBeNull();
  });
  it("leaves out an active member whose expiry already passed (the job moves them to grace)", () => {
    expect(boardSegment(candidate({ expires_on: "2031-03-14" }), TODAY)).toBeNull();
  });
  it("never lists lifetime levels or members without an expiry", () => {
    expect(boardSegment(candidate({ levelPeriod: "lifetime" }), TODAY)).toBeNull();
    expect(boardSegment(candidate({ expires_on: null }), TODAY)).toBeNull();
  });
  it("leaves out suspended, archived, pending and applied members", () => {
    for (const status of ["suspended", "archived", "pending_payment", "applied", "rejected"] as const) {
      expect(boardSegment(candidate({ status }), TODAY)).toBeNull();
    }
  });
  it("works across the year end", () => {
    expect(boardSegment(candidate({ expires_on: "2032-01-14" }), "2031-12-15")).toBe("due");
    expect(boardSegment(candidate({ expires_on: "2032-01-15" }), "2031-12-15")).toBeNull();
  });
});

describe("boardSegment: in grace", () => {
  it("lists every grace member", () => {
    expect(boardSegment(candidate({ status: "grace", expires_on: "2031-03-01" }), TODAY)).toBe("grace");
    expect(boardSegment(candidate({ status: "grace", expires_on: "2031-02-13" }), TODAY)).toBe("grace");
  });
});

describe("boardSegment: lapsed this month (Manila)", () => {
  const lapsed = (lapsedAt: string | null) => candidate({ status: "lapsed", expires_on: "2031-01-29", lapsedAt });

  it("includes a member who lapsed this month", () => {
    expect(boardSegment(lapsed("2031-03-02T00:05:00+08:00"), TODAY)).toBe("lapsed");
    expect(boardSegment(lapsed("2031-03-15T10:00:00+08:00"), TODAY)).toBe("lapsed");
  });
  it("leaves out a member who lapsed last month", () => {
    expect(boardSegment(lapsed("2031-02-10T08:00:00+08:00"), TODAY)).toBeNull();
  });
  it("uses the Manila month: 00:00 Manila on the 1st is this month, 23:59 on the last day is not", () => {
    expect(boardSegment(lapsed("2031-02-28T16:00:00Z"), TODAY)).toBe("lapsed");
    expect(boardSegment(lapsed("2031-02-28T15:59:59Z"), TODAY)).toBeNull();
  });
  it("leaves out the same month a year earlier and a lapse that was never recorded", () => {
    expect(boardSegment(lapsed("2030-03-15T08:00:00+08:00"), TODAY)).toBeNull();
    expect(boardSegment(lapsed(null), TODAY)).toBeNull();
    expect(boardSegment(lapsed("not a date"), TODAY)).toBeNull();
  });
  it("in January, a December lapse is last month", () => {
    expect(boardSegment(lapsed("2031-12-31T20:00:00+08:00"), "2032-01-05")).toBeNull();
    expect(boardSegment(lapsed("2032-01-01T00:00:00+08:00"), "2032-01-05")).toBe("lapsed");
  });
});

describe("manilaDateOf", () => {
  it("turns a timestamp into the Manila calendar day", () => {
    expect(manilaDateOf("2031-02-28T16:00:00Z")).toBe("2031-03-01");
    expect(manilaDateOf("2031-02-28T15:59:59Z")).toBe("2031-02-28");
    expect(manilaDateOf("nope")).toBeNull();
  });
});

describe("openAmountCentavos", () => {
  it("adds the balance of open invoices after confirmed payments", () => {
    expect(
      openAmountCentavos([
        {
          status: "open",
          amountCentavos: 150050,
          payments: [
            { status: "confirmed", amountCentavos: 50000 },
            { status: "pending", amountCentavos: 20000 },
            { status: "rejected", amountCentavos: 10000 },
          ],
        },
        { status: "open", amountCentavos: 50000, payments: [] },
        { status: "paid", amountCentavos: 150050, payments: [] },
        { status: "void", amountCentavos: 99900, payments: [] },
        { status: "waived", amountCentavos: 1000, payments: [] },
      ]),
    ).toBe(150050);
  });
  it("is 0 with no open invoice", () => {
    expect(openAmountCentavos([])).toBe(0);
  });
});

describe("buildBoardLists", () => {
  const row = (id: string, name: string, expiresOn: string, c: Partial<BoardCandidate>): BoardRow & { candidate: BoardCandidate } => ({
    memberId: id,
    memberNo: `BTT-${id}`,
    fullName: name,
    levelName: "Regular",
    expiresOn,
    openAmountCentavos: 150050,
    candidate: candidate({ expires_on: expiresOn, ...c }),
  });

  it("sorts members into the three lists by expiry date then name, and drops the rest", () => {
    const lists = buildBoardLists(
      [
        row("1", "Zed Due", "2031-03-20", {}),
        row("2", "Ana Due", "2031-03-20", {}),
        row("3", "Tess Today", TODAY, {}),
        row("4", "Far Future", "2031-05-01", {}),
        row("5", "Gino Grace", "2031-03-01", { status: "grace" }),
        row("6", "Lara Lapsed", "2031-01-29", { status: "lapsed", lapsedAt: "2031-03-02T00:05:00+08:00" }),
        row("7", "Paz Previous", "2030-12-31", { status: "lapsed", lapsedAt: "2031-02-10T08:00:00+08:00" }),
      ],
      TODAY,
    );
    expect(lists.due.map((r) => r.fullName)).toEqual(["Tess Today", "Ana Due", "Zed Due"]);
    expect(lists.grace.map((r) => r.fullName)).toEqual(["Gino Grace"]);
    expect(lists.lapsed.map((r) => r.fullName)).toEqual(["Lara Lapsed"]);
    expect(lists.due[0]).toEqual({
      memberId: "3",
      memberNo: "BTT-3",
      fullName: "Tess Today",
      levelName: "Regular",
      expiresOn: TODAY,
      openAmountCentavos: 150050,
    });
  });
});

describe("wording", () => {
  it("names the audience on the button", () => {
    expect(boardReminderButtonLabel("grace", 12)).toBe("Send reminder to 12 members in grace");
    expect(boardReminderButtonLabel("due", 1)).toBe("Send reminder to 1 member due in the next 30 days");
    expect(boardReminderButtonLabel("lapsed", 3)).toBe("Send reminder to 3 members who lapsed this month");
    expect(boardAudience("grace", 1234)).toBe("1,234 members in grace");
  });
  it("says how many were queued", () => {
    expect(boardReminderQueuedMessage("grace", 12)).toBe(
      "12 reminder emails queued for members in grace. They are in the Outbox; no real email is sent.",
    );
    expect(boardReminderQueuedMessage("due", 1)).toBe(
      "1 reminder email queued for the member due in the next 30 days. They are in the Outbox; no real email is sent.",
    );
    expect(boardReminderQueuedMessage("lapsed", 0)).toBe('No reminder was queued: the list "Lapsed this month" is empty now.');
  });
  it("never shows database text in errors", () => {
    expect(boardReminderErrorMessage({ code: "42501" })).toBe("Only owners and admins of this organization can send reminders.");
    expect(boardReminderErrorMessage({ code: "XX000" })).toBe("We could not queue the reminders. Please try again.");
    expect(boardReminderErrorMessage(null)).toBe("We could not queue the reminders. Please try again.");
  });
});

describe("the reminder email (same text as the SQL functions)", () => {
  const fields = {
    orgName: "Board Test T",
    memberName: "Gino Grace Testcase",
    memberNo: "BTT-00003",
    levelName: "Regular",
    expiresOn: "2031-03-01",
    openAmountCentavos: 150050,
  };
  it("subjects", () => {
    expect(boardReminderSubject("due", { orgName: "Board Test T", expiresOn: "2031-03-15" })).toBe(
      "Reminder: your Board Test T membership ends on 15 Mar 2031",
    );
    expect(boardReminderSubject("grace", fields)).toBe("Reminder: your Board Test T membership is in its grace period");
    expect(boardReminderSubject("lapsed", fields)).toBe("Your Board Test T membership has lapsed");
  });
  it("grace text with ₱ and a plain date", () => {
    expect(boardReminderText("grace", fields)).toBe(
      "Hi Gino Grace Testcase,\n\nYour Regular membership with Board Test T (member no. BTT-00003) ended on 1 Mar 2031 and is now in its grace period. Please renew soon to keep your membership.\n\n" +
        "Amount still open: ₱1,500.50. You can pay it from your member page.\n\nThis reminder was sent by Board Test T.",
    );
  });
  it("due text without member number or open amount", () => {
    expect(
      boardReminderText("due", { ...fields, memberName: "Tess Today Testcase", memberNo: null, expiresOn: "2031-03-15", openAmountCentavos: 0 }),
    ).toBe(
      "Hi Tess Today Testcase,\n\nYour Regular membership with Board Test T ends on 15 Mar 2031. Please renew before then to keep it active.\n\n" +
        "Contact us if you need your renewal invoice.\n\nThis reminder was sent by Board Test T.",
    );
  });
  it("lapsed text", () => {
    expect(
      boardReminderText("lapsed", { ...fields, memberName: "Lara Lapsed Testcase", memberNo: "BTT-00004", expiresOn: "2031-01-29", openAmountCentavos: 0 }),
    ).toBe(
      "Hi Lara Lapsed Testcase,\n\nYour Regular membership with Board Test T (member no. BTT-00004) has lapsed. It ended on 29 Jan 2031. Renew to have it reinstated.\n\n" +
        "Contact us if you need your renewal invoice.\n\nThis reminder was sent by Board Test T.",
    );
  });
});

describe("access", () => {
  it("officers and platform admins see the board; members and outsiders do not", () => {
    for (const access of ["owner", "admin", "treasurer", "platform_admin"]) expect(canViewRenewalsBoard(access)).toBe(true);
    for (const access of ["member", null, undefined, ""]) expect(canViewRenewalsBoard(access)).toBe(false);
  });
  it("only owners and admins send reminders", () => {
    expect(canSendBoardReminders("owner")).toBe(true);
    expect(canSendBoardReminders("admin")).toBe(true);
    for (const access of ["treasurer", "platform_admin", "member", null]) expect(canSendBoardReminders(access)).toBe(false);
  });
  it("accepts only the three segments", () => {
    expect(boardSegmentSchema.safeParse("grace").success).toBe(true);
    expect(boardSegmentSchema.safeParse("everyone").success).toBe(false);
  });
});
