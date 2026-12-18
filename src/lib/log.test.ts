import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { logError, redact, safeErrorDetails } from "./log";

/*
 * MEM-SEC: no log line may contain an email, phone number, token or full request body.
 * 1. logError()/redact() strip them from error messages (Postgres quotes failing values).
 * 2. A scan of every non-test source file checks that console.* calls only pass fixed text,
 *    error codes or logError()'s safe details: never an error object, a message, a request, a body,
 *    form data, headers or a personal field.
 */

const FAKE_EMAIL = "ana.prueba@example.com";
const FAKE_PHONE = "+63 917 123 4567";
const FAKE_JWT = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ0ZXN0In0.c2lnbmF0dXJlLW5vdC1yZWFs";

describe("redact", () => {
  it.each([
    [`duplicate key value violates unique constraint: Key (email)=(${FAKE_EMAIL}) already exists.`, FAKE_EMAIL],
    [`invalid phone ${FAKE_PHONE}`, "917 123 4567"],
    ["invalid phone 09171234567", "09171234567"],
    ["landline (02) 8123 4567 is wrong", "8123 4567"],
    [`Authorization: Bearer ${FAKE_JWT}`, FAKE_JWT],
    [`signed url ?token=${FAKE_JWT}`, FAKE_JWT],
    ["password=hunter2-not-real failed", "hunter2-not-real"],
    ["apikey: sb_secret_abcdef0123456789abcdef0123456789", "sb_secret_abcdef0123456789abcdef0123456789"],
    ["otp code=123456 rejected", "123456"],
  ])("removes personal data and tokens from %s", (input, secret) => {
    const out = redact(input);
    expect(out).not.toContain(secret);
  });

  it("keeps error codes, ids and plain words readable", () => {
    const id = "a0000000-0000-4000-8000-000000000001";
    expect(redact(`member ${id} not found (P0002)`)).toBe(`member ${id} not found (P0002)`);
  });

  it("shortens long messages (no full bodies)", () => {
    expect(redact("x ".repeat(1000)).length).toBeLessThanOrEqual(201);
  });
});

describe("safeErrorDetails / logError", () => {
  afterEach(() => vi.restoreAllMocks());

  it("logs only code, name and a redacted message, never other error fields", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    logError("save failed", {
      code: "23505",
      message: `Key (email)=(${FAKE_EMAIL}) already exists`,
      details: `Failing row contains (${FAKE_EMAIL}, ${FAKE_PHONE})`,
      hint: "token " + FAKE_JWT,
      body: { email: FAKE_EMAIL },
    });
    expect(spy).toHaveBeenCalledTimes(1);
    const line = JSON.stringify(spy.mock.calls[0]);
    expect(line).toContain("23505");
    expect(line).not.toContain(FAKE_EMAIL);
    expect(line).not.toContain("917");
    expect(line).not.toContain(FAKE_JWT);
    expect(line).not.toContain("Failing row");
  });

  it("handles missing and odd values", () => {
    expect(safeErrorDetails(null)).toEqual({});
    expect(safeErrorDetails(42)).toEqual({});
    expect(safeErrorDetails(`for ${FAKE_EMAIL}`)).toEqual({ message: "for [email]" });
    expect(safeErrorDetails(new TypeError("fetch failed"))).toEqual({ name: "TypeError", message: "fetch failed" });
  });
});

// ---------------------------------------------------------------------------------------------
// Source scan
// ---------------------------------------------------------------------------------------------
const SRC = join(__dirname, "..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

/** The argument text of every console.<level>( ... ) call in `source`. */
function consoleCalls(source: string): string[] {
  const calls: string[] = [];
  const re = /console\.(log|info|warn|error|debug|trace)\s*\(/g;
  while (re.exec(source) !== null) {
    let depth = 1;
    let i = re.lastIndex;
    while (i < source.length && depth > 0) {
      if (source[i] === "(") depth++;
      else if (source[i] === ")") depth--;
      i++;
    }
    calls.push(source.slice(re.lastIndex, i - 1));
  }
  return calls;
}

/** Why a console call's arguments are unsafe, or null when they are fine. */
export function unsafeLogReason(args: string): string | null {
  // Text inside string literals is fixed and fine; only check the code around it.
  const code = args
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/'(?:[^'\\]|\\.)*'/g, "''")
    .replace(/`(?:[^`\\$]|\\.|\$(?!\{))*`/g, "``")
    // Template literal expressions are code: keep them, drop the fixed text around them.
    .replace(/`((?:[^`\\]|\\.)*)`/g, (_m, body: string) => (body.match(/\$\{[^}]*\}/g) ?? []).join(" "));
  const forbidden =
    /\b(message|details|hint|stack|email|e_mail|phone|mobile|token|access_token|refresh_token|password|secret|apikey|api_key|body|formData|headers|request|req|cookies?|ip)\b/i;
  const hit = code.match(forbidden);
  if (hit) return `passes "${hit[0]}"`;
  // A bare identifier argument (error, err, e, data, values, ...) logs a whole object.
  for (const part of code.split(",").map((p) => p.trim())) {
    if (/^[A-Za-z_$][\w$]*$/.test(part)) return `passes the whole value "${part}"`;
  }
  return null;
}

describe("console calls in the source", () => {
  it("the scan itself recognises unsafe calls", () => {
    expect(unsafeLogReason('"save failed", error')).toMatch(/whole value/);
    expect(unsafeLogReason('"save failed", { code: error.code, message: error.message }')).toMatch(/message/);
    expect(unsafeLogReason("`sent to ${email}`")).toMatch(/email/);
    expect(unsafeLogReason('"bad request", await request.text()')).toMatch(/request/);
    expect(unsafeLogReason('"form", Object.fromEntries(formData)')).toMatch(/formData/);
    expect(unsafeLogReason('"save failed", error.code')).toBeNull();
    expect(unsafeLogReason('"save failed", { code: error.code }')).toBeNull();
    expect(unsafeLogReason('"the message was sent"')).toBeNull();
    expect(unsafeLogReason("`audit ${action} failed`, error.code")).toBeNull();
  });

  it("never log an error object, a message, a request, a body or a personal field", () => {
    const problems: string[] = [];
    for (const file of sourceFiles(SRC)) {
      if (file.endsWith(join("lib", "log.ts"))) continue; // the safe logger itself
      for (const args of consoleCalls(readFileSync(file, "utf8"))) {
        const reason = unsafeLogReason(args);
        if (reason) problems.push(`${relative(SRC, file)}: console call ${reason}: ${args.replace(/\s+/g, " ").trim()}`);
      }
    }
    expect(problems, "use logError() from @/lib/log instead").toEqual([]);
  });
});
