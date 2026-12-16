/**
 * ThinkBIT brand colour as a hex value, for the few places that cannot read the CSS theme tokens:
 * the membership card SVG (a standalone picture that is also exported as PNG) and the colour
 * picker's starting value (<input type="color"> only takes #rrggbb).
 *
 * Everywhere else use the tokens (bg-brand, text-primary, ...) from src/app/globals.css; keep this
 * value equal to --brand there. See UI.md "Colours and dark mode".
 */
export const BRAND_HEX = "#2457d6";

/** Example value shown in the organization colour field. */
export const BRAND_HEX_EXAMPLE = "#1d4ed8";
