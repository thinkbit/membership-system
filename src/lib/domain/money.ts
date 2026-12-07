/**
 * Money helpers. All amounts are stored and passed around as integer centavos (PHP x 100).
 * Convert to pesos only for display or user input.
 */

const PESO_SIGN = "₱";

function assertCentavos(centavos: number): void {
  if (!Number.isSafeInteger(centavos)) {
    throw new RangeError(`Centavos must be a safe integer, got ${centavos}`);
  }
}

function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** 123450 -> "₱1,234.50"; -5000 -> "-₱50.00". */
export function formatPhp(centavos: number): string {
  assertCentavos(centavos);
  const sign = centavos < 0 ? "-" : "";
  const abs = Math.abs(centavos);
  const pesos = Math.floor(abs / 100);
  const cents = abs % 100;
  return `${sign}${PESO_SIGN}${groupThousands(String(pesos))}.${String(cents).padStart(2, "0")}`;
}

/** Pesos (number) -> centavos, rounded to the nearest centavo. 1234.5 -> 123450. */
export function pesosToCentavos(pesos: number): number {
  if (!Number.isFinite(pesos)) throw new RangeError(`Pesos must be finite, got ${pesos}`);
  const centavos = Math.round(pesos * 100);
  assertCentavos(centavos);
  return centavos === 0 ? 0 : centavos; // avoid -0
}

/** Centavos -> pesos (number), for charts or number inputs. 123450 -> 1234.5. */
export function centavosToPesos(centavos: number): number {
  assertCentavos(centavos);
  return centavos / 100;
}

/**
 * Parses user-typed pesos into centavos without floating-point error.
 * Accepts "1234", "1,234.50", "₱1,234.5", " PHP 99.99 ". Rejects negatives, more than two
 * decimals and anything else. Returns null when the input is not a valid amount.
 */
export function parsePhp(input: string): number | null {
  const cleaned = input
    .trim()
    .replace(/^(₱|PHP|Php|php|P)\s*/, "")
    .trim();
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/.test(cleaned)) return null;

  const [whole, fraction = ""] = cleaned.replace(/,/g, "").split(".");
  const centavos = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(centavos) ? centavos : null;
}
