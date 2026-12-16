import { formatPhp } from "@/lib/domain/money";
import { cn } from "@/lib/utils";

/**
 * An amount in pesos (MEM-06-4): always formatPhp() ("₱1,234.50", 2 decimals), tabular digits so
 * columns line up, and never wrapped between the sign and the digits. Right-align it in tables
 * with the cell's `text-right`.
 */
export function Amount({ centavos, className }: { centavos: number; className?: string }) {
  return <span className={cn("whitespace-nowrap tabular-nums", className)}>{formatPhp(centavos)}</span>;
}
