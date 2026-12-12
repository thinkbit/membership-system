/**
 * Light / dark / system theme (UI.md "Dark mode"). The choice is stored in localStorage under
 * THEME_STORAGE_KEY; "system" (or nothing stored) follows the device setting. The `dark` class on
 * <html> switches every token in globals.css. THEME_INIT_SCRIPT runs in <head> before the first
 * paint, so a dark-mode user never sees a white flash.
 */
export const THEMES = ["light", "dark", "system"] as const;
export type Theme = (typeof THEMES)[number];

export const THEME_STORAGE_KEY = "membership-theme";

export function parseTheme(value: unknown): Theme {
  return typeof value === "string" && (THEMES as readonly string[]).includes(value) ? (value as Theme) : "system";
}

/** Whether the page should be dark for a stored choice and the device preference. */
export function resolveDark(theme: Theme, systemPrefersDark: boolean): boolean {
  return theme === "dark" || (theme === "system" && systemPrefersDark);
}

export const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem(${JSON.stringify(
  THEME_STORAGE_KEY,
)});var d=t==="dark"||((t!=="light")&&window.matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",d);}catch(e){}})();`;
