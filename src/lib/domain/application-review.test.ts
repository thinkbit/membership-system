import { describe, expect, it } from "vitest";

import {
  canReviewApplications,
  canViewApplications,
  decisionMessage,
  DECISION_INVALID_MESSAGE,
  describeAnswers,
  parseDecisionResult,
  parseQueueStatus,
  parseReviewInput,
  REJECT_NOTE_REQUIRED_MESSAGE,
  reviewErrorMessage,
} from "./application-review";

describe("who may use the review queue", () => {
  it("lets owners and admins review", () => {
    expect(canReviewApplications("owner")).toBe(true);
    expect(canReviewApplications("admin")).toBe(true);
  });

  it.each(["treasurer", "member", "platform_admin", null, undefined, "Owner"])("does not let %j review", (access) => {
    expect(canReviewApplications(access)).toBe(false);
  });

  it("shows the queue read-only to platform admins, never to treasurers or members", () => {
    expect(canViewApplications("platform_admin")).toBe(true);
    expect(canViewApplications("treasurer")).toBe(false);
    expect(canViewApplications("member")).toBe(false);
  });
});

describe("parseReviewInput", () => {
  it("approves without a note (empty note becomes null)", () => {
    expect(parseReviewInput({ decision: "approve", notes: "   " })).toEqual({
      ok: true,
      data: { decision: "approve", notes: null },
    });
    expect(parseReviewInput({ decision: "approve" })).toEqual({ ok: true, data: { decision: "approve", notes: null } });
  });

  it("keeps a trimmed note", () => {
    expect(parseReviewInput({ decision: "reject", notes: "  Not a graduate.  " })).toEqual({
      ok: true,
      data: { decision: "reject", notes: "Not a graduate." },
    });
  });

  it("requires a note to reject", () => {
    expect(parseReviewInput({ decision: "reject", notes: "" })).toEqual({
      ok: false,
      errors: { notes: REJECT_NOTE_REQUIRED_MESSAGE },
    });
  });

  it("limits the note to 1000 characters", () => {
    expect(parseReviewInput({ decision: "approve", notes: "x".repeat(1000) }).ok).toBe(true);
    expect(parseReviewInput({ decision: "approve", notes: "x".repeat(1001) })).toMatchObject({
      ok: false,
      errors: { notes: expect.stringMatching(/1000/) },
    });
  });

  it.each([undefined, "", "APPROVE", "delete", 1, ["approve"]])("rejects the decision %j", (decision) => {
    expect(parseReviewInput({ decision, notes: "x" })).toEqual({ ok: false, errors: { decision: DECISION_INVALID_MESSAGE } });
  });

  it("rejects a note that is not text", () => {
    expect(parseReviewInput({ decision: "approve", notes: 5 })).toMatchObject({ ok: false, errors: { notes: expect.any(String) } });
  });
});

describe("parseQueueStatus", () => {
  it("defaults to the submitted queue", () => {
    expect(parseQueueStatus(undefined)).toBe("submitted");
    expect(parseQueueStatus("everything")).toBe("submitted");
    expect(parseQueueStatus(["approved"])).toBe("submitted");
  });

  it("accepts the three statuses", () => {
    expect(parseQueueStatus("approved")).toBe("approved");
    expect(parseQueueStatus("rejected")).toBe("rejected");
  });
});

describe("reviewErrorMessage", () => {
  it("explains each database error code", () => {
    expect(reviewErrorMessage({ code: "AP001" })).toMatch(/already decided/);
    expect(reviewErrorMessage({ code: "AP002" })).toBe(REJECT_NOTE_REQUIRED_MESSAGE);
    expect(reviewErrorMessage({ code: "23505" })).toMatch(/already exists/);
    expect(reviewErrorMessage({ code: "42501" })).toMatch(/not allowed/);
  });

  it("shows the level trigger message, which names the level and limit", () => {
    const message = 'The level "Associate" is full: it allows at most 2 members.';
    expect(reviewErrorMessage({ code: "ML001", message })).toBe(message);
  });

  it("never shows other raw database messages", () => {
    expect(reviewErrorMessage({ code: "XX000", message: "internal detail" })).toBe(
      "We could not save the decision. Please try again.",
    );
    expect(reviewErrorMessage(null)).toMatch(/try again/);
  });
});

describe("parseDecisionResult", () => {
  it("reads approved and rejected results", () => {
    expect(parseDecisionResult({ status: "approved", member_no: "SAA-00042", invoice_no: "INV-00101", member_id: "x" })).toEqual({
      status: "approved",
      memberNo: "SAA-00042",
      invoiceNo: "INV-00101",
    });
    expect(parseDecisionResult({ status: "rejected" })).toEqual({ status: "rejected" });
  });

  it.each([null, "approved", { status: "approved" }, { status: "other" }])("returns null for %j", (value) => {
    expect(parseDecisionResult(value)).toBeNull();
  });

  it("builds the confirmation message", () => {
    expect(decisionMessage("Juana", { status: "approved", memberNo: "SAA-00042", invoiceNo: "INV-00101" })).toMatch(
      /SAA-00042.*INV-00101/,
    );
    expect(decisionMessage("Juana", { status: "rejected" })).toMatch(/rejected/);
  });
});

describe("describeAnswers", () => {
  const fields = [
    { id: "f1", label: "Course / Degree" },
    { id: "f2", label: "Shirt size" },
  ];

  it("labels answers in the form's field order and keeps unknown keys", () => {
    expect(describeAnswers({ how_did_you_hear: "A friend", f2: "M", f1: "BS Math" }, fields)).toEqual([
      { label: "Course / Degree", value: "BS Math" },
      { label: "Shirt size", value: "M" },
      { label: "how_did_you_hear", value: "A friend" },
    ]);
  });

  it("ignores values that are not plain text and bad shapes", () => {
    expect(describeAnswers({ f1: { nested: true }, f2: null }, fields)).toEqual([]);
    expect(describeAnswers(null, fields)).toEqual([]);
    expect(describeAnswers(["x"], fields)).toEqual([]);
  });
});
