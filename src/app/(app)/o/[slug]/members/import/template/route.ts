import { IMPORT_TEMPLATE_CSV } from "@/lib/domain/member-import";

/** The import template: a header row and one fake example member. Holds no org data. */
export function GET() {
  return new Response(IMPORT_TEMPLATE_CSV, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="members-import-template.csv"',
      "Cache-Control": "no-store",
    },
  });
}
