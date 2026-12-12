import { describe, expect, it } from "vitest";

import {
  auditActionKind,
  auditActorLabel,
  auditChanges,
  auditFieldLabel,
  canViewAuditLog,
  describeAuditAction,
  encodeAuditCursor,
  formatAuditTime,
  formatAuditValue,
  parseAuditCursor,
} from "./audit-log";

describe("canViewAuditLog", () => {
  it("lets only the owner in", () => {
    expect(canViewAuditLog("owner")).toBe(true);
    for (const access of ["admin", "treasurer", "member", "platform_admin", null, undefined, ""]) {
      expect(canViewAuditLog(access)).toBe(false);
    }
  });
});

describe("describeAuditAction", () => {
  it("names trigger actions in plain words", () => {
    expect(describeAuditAction("membership_level.create")).toBe("Level created");
    expect(describeAuditAction("member.update")).toBe("Member edited");
    expect(describeAuditAction("invoice.delete")).toBe("Invoice deleted");
    expect(describeAuditAction("payment.update")).toBe("Payment edited");
    expect(describeAuditAction("org_role.create")).toBe("Officer role created");
  });

  it("handles actions written by log_audit() and unknown ones", () => {
    expect(describeAuditAction("membership_level.reorder")).toBe("Level moved");
    expect(describeAuditAction("application.auto_approve")).toBe("Application approved automatically");
    expect(describeAuditAction("organization.update_branding")).toBe("Organization: update branding");
    expect(describeAuditAction("renewals.run")).toBe("Renewals run");
    expect(describeAuditAction("system.job")).toBe("System: job");
    expect(describeAuditAction("standalone")).toBe("Standalone");
  });

  it("gives each kind of change its own badge", () => {
    expect(auditActionKind("member.create")).toBe("create");
    expect(auditActionKind("member.update")).toBe("update");
    expect(auditActionKind("member.delete")).toBe("delete");
    expect(auditActionKind("membership_level.reorder")).toBe("other");
  });
});

describe("formatAuditValue and auditFieldLabel", () => {
  it("shows money columns in pesos and other values as text", () => {
    expect(formatAuditValue("dues_centavos", 120000)).toBe(formatAuditValue("amount_centavos", 120000));
    expect(formatAuditValue("dues_centavos", 120000)).toMatch(/₱\s?1,200\.00/);
    expect(formatAuditValue("max_members", 1500)).toBe("1,500");
    expect(formatAuditValue("active", true)).toBe("Yes");
    expect(formatAuditValue("active", false)).toBe("No");
    expect(formatAuditValue("description", null)).toBe("—");
    expect(formatAuditValue("batch", "")).toBe("—");
    expect(formatAuditValue("directory_fields", [])).toBe("—");
    expect(formatAuditValue("custom", { course: "BS IT" })).toBe('{"course":"BS IT"}');
    expect(formatAuditValue("role", "treasurer")).toBe("treasurer");
  });

  it("labels columns for people", () => {
    expect(auditFieldLabel("dues_centavos")).toBe("Dues");
    expect(auditFieldLabel("full_name")).toBe("Full name");
    expect(auditFieldLabel("grace_days")).toBe("Grace days");
  });
});

describe("auditChanges", () => {
  it("lists only the changed fields of an edit, before and after", () => {
    expect(auditChanges({ dues_centavos: 12300, description: null }, { dues_centavos: 45600, description: "New" })).toEqual([
      { field: "dues_centavos", label: "Dues", before: formatAuditValue("dues_centavos", 12300), after: formatAuditValue("dues_centavos", 45600) },
      { field: "description", label: "Description", before: "—", after: "New" },
    ]);
  });

  it("shows a created row as its new values, without bookkeeping columns or empty fields", () => {
    const changes = auditChanges(null, {
      id: "f0000000-0000-4000-8000-000000000001",
      org_id: "a0000000-0000-4000-8000-000000000001",
      created_at: "2026-12-11T00:00:00Z",
      role: "treasurer",
      description: null,
    });
    expect(changes).toEqual([{ field: "role", label: "Role", before: "—", after: "treasurer" }]);
  });

  it("shows a deleted row as its old values", () => {
    expect(auditChanges({ id: "x", invoice_no: "INV-00001", status: "void" }, null)).toEqual([
      { field: "invoice_no", label: "Invoice no.", before: "INV-00001", after: "—" },
      { field: "status", label: "Status", before: "void", after: "—" },
    ]);
  });

  it("ignores values that are not objects", () => {
    expect(auditChanges(null, null)).toEqual([]);
    expect(auditChanges("text", [1, 2])).toEqual([]);
  });
});

describe("auditActorLabel and formatAuditTime", () => {
  it("names the actor, falls back to the email, and calls jobs System", () => {
    expect(auditActorLabel({ actor_id: "u1", actor_name: "Olivia Sample", actor_email: "olivia@example.com" })).toBe("Olivia Sample");
    expect(auditActorLabel({ actor_id: "u1", actor_name: " ", actor_email: "olivia@example.com" })).toBe("olivia@example.com");
    expect(auditActorLabel({ actor_id: null, actor_name: null, actor_email: null })).toBe("System");
  });

  it("shows times in Manila", () => {
    // 16:30 UTC is 00:30 the next day in Manila (UTC+8).
    expect(formatAuditTime("2026-12-10T16:30:00Z")).toMatch(/Dec 11, 2026/);
    expect(formatAuditTime("2026-12-10T16:30:00Z")).toMatch(/12:30/);
    expect(formatAuditTime("not a date")).toBe("—");
  });
});

describe("audit cursor", () => {
  const cursor = { createdAt: "2026-12-11T00:34:41.123456+00:00", id: "f0000000-0000-4000-8000-000000000005" };

  it("round-trips the last row's time and id", () => {
    expect(parseAuditCursor(encodeAuditCursor(cursor))).toEqual(cursor);
  });

  it("treats anything malformed as the newest page", () => {
    for (const value of [undefined, ["a", "b"], "", "garbage", `${cursor.createdAt}~not-a-uuid`, `yesterday~${cursor.id}`, "x".repeat(200)]) {
      expect(parseAuditCursor(value)).toBeNull();
    }
  });
});
