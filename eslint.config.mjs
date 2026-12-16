import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

/**
 * MEM-UI: colours come only from the theme tokens in src/app/globals.css (UI.md "Colours and
 * dark mode"), and text is written in sentence case. These patterns flag, in any string or
 * template literal under src/: hex colours, CSS colour functions, Tailwind palette classes
 * (bg-red-500, text-white, border-black, ...) and the `uppercase` class.
 */
const PALETTE =
  "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|white|black";
const UTILITIES = "bg|text|border|ring|outline|fill|stroke|from|via|to|decoration|divide|shadow|accent|caret|placeholder";
const COLOUR_PATTERNS = [
  {
    regex: "(?:^|[^\\w&#])#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![\\w-])",
    message: "Hard-coded hex colour. Use a theme token (bg-primary, text-muted-foreground, ...); see UI.md.",
  },
  {
    regex: "\\b(?:rgba?|hsla?|oklch|oklab|lch|lab|hwb)\\(",
    message: "Hard-coded colour function. Add or use a theme token in globals.css instead; see UI.md.",
  },
  {
    regex: `(?:^|[\\s:"'!\\[])(?:${UTILITIES})-(?:[trblxyse]-)?(?:${PALETTE})(?:-\\d{2,3})?(?:\\/\\d+)?(?=$|[\\s"'\\]])`,
    message: "Tailwind palette colour. Use a theme token class (bg-card, text-destructive, bg-paper, ...); see UI.md.",
  },
  {
    regex: "(?:^|\\s)uppercase(?=$|\\s)",
    message: "All-caps text. Write labels in sentence case instead of the uppercase class; see UI.md.",
  },
];

const colourRule = [
  "error",
  ...COLOUR_PATTERNS.flatMap(({ regex, message }) => [
    { selector: `Literal[value=/${regex}/]`, message },
    { selector: `TemplateElement[value.raw=/${regex}/]`, message },
  ]),
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: [
      "src/**/*.test.{ts,tsx}",
      // Allowed exceptions (UI.md "Colours and dark mode"):
      // the single hex copy of the brand colour, for places that cannot read CSS variables;
      "src/config/brand.ts",
      // the membership card is a standalone SVG/PNG picture, so it carries its own colours;
      "src/lib/domain/membership-card.ts",
      // the contrast calculation for an org's own brand colour returns hex text colours.
      "src/lib/domain/organization-settings.ts",
    ],
    rules: { "no-restricted-syntax": colourRule },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
