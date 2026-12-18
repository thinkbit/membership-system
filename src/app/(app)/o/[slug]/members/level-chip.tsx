import { Badge } from "@/components/ui/badge";

/**
 * The member's level as a tinted chip (UI.md "Brand"). Levels are named by each organization, so
 * the tone comes from a few common words in the name; any other level stays neutral. The name is
 * always written out, so the colour only helps scanning.
 */
export function levelTone(name: string): "brand" | "people" | "money" | "quiet" {
  const n = name.toLowerCase();
  if (/lifetime|patron|honou?r/.test(n)) return "people";
  if (/student|junior|young/.test(n)) return "money";
  if (/regular|annual|monthly|associate/.test(n)) return "brand";
  return "quiet";
}

export function LevelChip({ name }: { name: string }) {
  return <Badge variant={levelTone(name)}>{name}</Badge>;
}
