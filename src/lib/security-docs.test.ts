import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/*
 * MEM-SEC: SECURITY.md lists every table with RLS and its policies. This keeps the list complete:
 * a migration that creates a table in schema membership, or a policy on one, must add it there.
 * (supabase/tests/security_hardening.test.sql checks in Postgres that every table has RLS on and
 * at least one policy.)
 */

const ROOT = join(__dirname, "..", "..");
const migrations = readdirSync(join(ROOT, "supabase", "migrations"))
  .filter((f) => f.endsWith(".sql"))
  .map((f) => readFileSync(join(ROOT, "supabase", "migrations", f), "utf8"))
  .join("\n");
const securityMd = readFileSync(join(ROOT, "SECURITY.md"), "utf8");

const tables = [...new Set([...migrations.matchAll(/create table (?:if not exists )?membership\.(\w+)/gi)].map((m) => m[1]))];
const dropped = new Set([...migrations.matchAll(/drop table (?:if exists )?membership\.(\w+)/gi)].map((m) => m[1]));
const policies = [
  ...new Set(
    [...migrations.matchAll(/create policy "?(\w+)"?\s+on\s+membership\.\w+/gi)].map((m) => m[1]),
  ),
];
const droppedPolicies = new Set(
  [...migrations.matchAll(/drop policy (?:if exists )?"?(\w+)"?\s+on\s+membership\.\w+/gi)].map((m) => m[1]),
);

describe("SECURITY.md", () => {
  it("finds the tables and policies in the migrations", () => {
    expect(tables.length).toBeGreaterThan(15);
    expect(policies.length).toBeGreaterThan(40);
  });

  it("lists every table of schema membership", () => {
    const missing = tables.filter((t) => !dropped.has(t) && !securityMd.includes(`| \`${t}\` |`));
    expect(missing, "add these tables to SECURITY.md (Tables and Policies)").toEqual([]);
  });

  it("lists every policy that is still in place", () => {
    // A policy dropped and re-created later is still in place; one only dropped is not.
    const lastIndex = (...needles: string[]) => Math.max(...needles.map((n) => migrations.lastIndexOf(n)));
    const stillInPlace = (name: string) =>
      lastIndex(`create policy ${name}`, `create policy "${name}"`) >
      lastIndex(`drop policy ${name}`, `drop policy if exists ${name}`, `drop policy if exists "${name}"`);
    const live = policies.filter((p) => !droppedPolicies.has(p) || stillInPlace(p));
    const missing = live.filter((p) => !securityMd.includes(`\`${p}\``));
    expect(missing, "add these policies to SECURITY.md (Policies)").toEqual([]);
  });

  it("says every bucket is private and has a dependency audit result", () => {
    for (const bucket of ["org-logos", "member-photos", "payment-proofs", "custom-field-files"]) {
      expect(securityMd).toMatch(new RegExp(`\\| \`${bucket}\` \\| no \\|`));
    }
    expect(securityMd).toMatch(/npm audit/);
  });
});
