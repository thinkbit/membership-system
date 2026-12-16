// Checks the MEM-UI colour rule in eslint.config.mjs: hard-coded colours and all-caps classes are
// reported, theme tokens are not, and the one hex copy of the brand colour matches globals.css.
import { readFileSync } from "node:fs";
import path from "node:path";

import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

import { BRAND_HEX } from "@/config/brand";

const root = path.resolve(__dirname, "../../..");
const eslint = new ESLint({ cwd: root });

async function colourErrors(code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: path.join(root, "src/components/colour-check-sample.tsx") });
  return result.messages.filter((m) => m.ruleId === "no-restricted-syntax").map((m) => m.message);
}

describe("colour lint rule", () => {
  it.each([
    'export const a = <div className="bg-white p-2" />;',
    'export const a = <div className="text-red-600" />;',
    'export const a = <div className="border-amber-300/60" />;',
    'export const a = <div className="hover:bg-black/50" />;',
    'export const a = <div style={{ color: "#2457d6" }} />;',
    'export const a = <div style={{ background: "rgb(0 0 0)" }} />;',
    "export const a = (x: boolean) => <div className={`p-2 ${x ? \"bg-green-50\" : \"\"}`} />;",
    'export const a = <p className="text-xs uppercase" />;',
  ])("reports %s", async (code) => {
    expect(await colourErrors(code)).toHaveLength(1);
  });

  it.each([
    'export const a = <div className="bg-card text-foreground border" />;',
    'export const a = <div className="bg-destructive/10 text-destructive-foreground bg-paper" />;',
    'export const a = <a href="#main-content">Skip</a>;',
    'export const a = <p className="normal-case">Uppercase letters are fine in text</p>;',
  ])("allows %s", async (code) => {
    expect(await colourErrors(code)).toEqual([]);
  });
});

describe("brand colour", () => {
  it("BRAND_HEX matches --brand in globals.css", () => {
    const css = readFileSync(path.join(root, "src/app/globals.css"), "utf8");
    const start = css.indexOf(":root {");
    const rootBlock = css.slice(start, css.indexOf("}", start));
    expect(rootBlock).toMatch(new RegExp(`--brand:\\s*${BRAND_HEX}\\s*;`, "i"));
  });
});
