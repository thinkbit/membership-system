import { z } from "zod";

/**
 * Opt-in member directory (MEM-08-5). Pure rules shared by the portal directory, the member's
 * directory settings and the public directory; the database functions member_directory() and
 * public_directory() (migration ..._member_directory.sql) apply the same rules to the data.
 *
 *   - The org turns the directory on (settings.directory_enabled, owners and admins only).
 *   - A member appears only after opting in, and only while in good standing (active or grace).
 *   - Their name is always shown; every other value only when they chose it.
 *   - Email and phone are shown to signed-in members only, never on the public page.
 */

export const DIRECTORY_PAGE_SIZE = 24;
export const DIRECTORY_SEARCH_MAX_LENGTH = 100;
export const DIRECTORY_BATCH_MAX_LENGTH = 50;
export const DIRECTORY_MAX_PAGE = 1000;

export const STANDARD_DIRECTORY_FIELDS = ["level", "batch", "member_no", "member_since", "email", "phone"] as const;
export type StandardDirectoryField = (typeof STANDARD_DIRECTORY_FIELDS)[number];

/** A standard field, or `custom:<custom_fields.id>`. Same pattern as the DB check constraint. */
export type DirectoryFieldKey = StandardDirectoryField | `custom:${string}`;

export const STANDARD_FIELD_LABELS: Record<StandardDirectoryField, string> = {
  level: "Membership level",
  batch: "Batch",
  member_no: "Member number",
  member_since: "Member since",
  email: "Email address",
  phone: "Phone number",
};

/** Shown only in the members-only directory, never on the public page. */
export const MEMBERS_ONLY_FIELDS: ReadonlySet<StandardDirectoryField> = new Set(["email", "phone"]);

export type DirectoryFieldOption = {
  key: DirectoryFieldKey;
  label: string;
  /** True for email and phone: never shown on the public page. */
  membersOnly: boolean;
};

export type DirectoryCustomField = { id: string; label: string; fieldType: string; showInDirectory: boolean };

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function customFieldKey(fieldId: string): DirectoryFieldKey {
  return `custom:${fieldId}`;
}

/** The DB check: a standard field, or custom:<lowercase uuid>. */
export function isDirectoryFieldKey(value: unknown): value is DirectoryFieldKey {
  if (typeof value !== "string") return false;
  if ((STANDARD_DIRECTORY_FIELDS as readonly string[]).includes(value)) return true;
  return value.startsWith("custom:") && UUID_PATTERN.test(value.slice("custom:".length));
}

/** Custom fields the org lets members show: marked show_in_directory, and never file uploads. */
export function directoryCustomFields(fields: readonly DirectoryCustomField[]): DirectoryCustomField[] {
  return fields.filter((f) => f.showInDirectory && f.fieldType !== "file" && UUID_PATTERN.test(f.id));
}

/** Every field a member of this org can choose, standard fields first, in a stable order. */
export function directoryFieldOptions(customFields: readonly DirectoryCustomField[]): DirectoryFieldOption[] {
  return [
    ...STANDARD_DIRECTORY_FIELDS.map((key) => ({
      key,
      label: STANDARD_FIELD_LABELS[key],
      membersOnly: MEMBERS_ONLY_FIELDS.has(key),
    })),
    ...directoryCustomFields(customFields).map((f) => ({ key: customFieldKey(f.id), label: f.label, membersOnly: false })),
  ];
}

export type DirectoryChoices = { optIn: boolean; fields: DirectoryFieldKey[] };

export type DirectoryChoicesResult = { ok: true; data: DirectoryChoices } | { ok: false; message: string };

/**
 * Validates the member's directory settings form. Only fields offered to this org's members are
 * accepted (an unknown or no-longer-offered key is refused, not silently dropped); the result is
 * de-duplicated and in the order of `options`.
 */
export function parseDirectoryChoices(
  input: { optIn: unknown; fields: readonly unknown[] },
  options: readonly DirectoryFieldOption[],
): DirectoryChoicesResult {
  const allowed = new Set<string>(options.map((o) => o.key));
  if (input.fields.length > options.length + 5) return { ok: false, message: "Choose fewer fields." };
  for (const field of input.fields) {
    if (typeof field !== "string" || !allowed.has(field)) {
      return { ok: false, message: "One of the chosen fields is not available. Reload the page and try again." };
    }
  }
  const chosen = new Set(input.fields as string[]);
  return {
    ok: true,
    data: {
      optIn: input.optIn === "on" || input.optIn === "true" || input.optIn === true,
      fields: options.map((o) => o.key).filter((key) => chosen.has(key)),
    },
  };
}

/** Keeps only the stored keys that are still offered (a custom field may since have been hidden). */
export function currentChoices(stored: readonly string[], options: readonly DirectoryFieldOption[]): DirectoryFieldKey[] {
  const storedSet = new Set(stored);
  return options.map((o) => o.key).filter((key) => storedSet.has(key));
}

// ---------------------------------------------------------------------------------------------
// Search and filters (URL query)
// ---------------------------------------------------------------------------------------------

export type DirectoryQuery = { search: string; levelId: string | null; batch: string; page: number };

const firstValue = (v: unknown) => (Array.isArray(v) ? v[0] : v);
const cleanText = (max: number) =>
  z.preprocess(
    (v) => (typeof firstValue(v) === "string" ? (firstValue(v) as string).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : ""),
    z.string(),
  );

const querySchema = z.object({
  q: cleanText(DIRECTORY_SEARCH_MAX_LENGTH),
  level: z.preprocess((v) => {
    const s = firstValue(v);
    return typeof s === "string" && UUID_PATTERN.test(s.toLowerCase()) ? s.toLowerCase() : null;
  }, z.string().nullable()),
  batch: cleanText(DIRECTORY_BATCH_MAX_LENGTH),
  page: z.preprocess((v) => {
    const n = Number(firstValue(v));
    return Number.isInteger(n) && n >= 1 ? Math.min(n, DIRECTORY_MAX_PAGE) : 1;
  }, z.number()),
});

/** Reads ?q=&level=&batch=&page= leniently: anything malformed falls back to "no filter" or page 1. */
export function parseDirectoryQuery(params: Record<string, string | string[] | undefined>): DirectoryQuery {
  const parsed = querySchema.parse(params);
  return { search: parsed.q, levelId: parsed.level, batch: parsed.batch, page: parsed.page };
}

export function hasDirectoryFilters(query: DirectoryQuery): boolean {
  return query.search !== "" || query.levelId !== null || query.batch !== "";
}

/** `?q=...&level=...` for links (pagination keeps the search and filters). Empty values are left out. */
export function directoryQueryString(query: DirectoryQuery, page = query.page): string {
  const params = new URLSearchParams();
  if (query.search) params.set("q", query.search);
  if (query.levelId) params.set("level", query.levelId);
  if (query.batch) params.set("batch", query.batch);
  if (page > 1) params.set("page", String(page));
  const s = params.toString();
  return s ? `?${s}` : "";
}

// ---------------------------------------------------------------------------------------------
// Result of member_directory() / public_directory()
// ---------------------------------------------------------------------------------------------

const entrySchema = z.object({
  name: z.string(),
  level: z.string().optional(),
  batch: z.string().optional(),
  member_no: z.string().optional(),
  member_since: z.string().optional(),
  email: z.string().optional(),
  phone: z.string().optional(),
  custom: z.array(z.object({ label: z.string(), value: z.string() })).optional(),
});

const pageSchema = z.object({
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  page_size: z.number().int().positive(),
  entries: z.array(entrySchema),
  levels: z.array(z.object({ id: z.string(), name: z.string() })),
  batches: z.array(z.string()),
});

export type DirectoryEntry = {
  name: string;
  level?: string;
  batch?: string;
  memberNo?: string;
  memberSince?: string;
  email?: string;
  phone?: string;
  custom: { label: string; value: string }[];
};

export type DirectoryPage = {
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
  entries: DirectoryEntry[];
  levels: { id: string; name: string }[];
  batches: string[];
};

/**
 * Turns the function's JSON into typed entries. `includeContact: false` (public page) drops email
 * and phone even if they were ever returned, as a second line of defence.
 */
export function parseDirectoryPage(json: unknown, { includeContact }: { includeContact: boolean }): DirectoryPage {
  const p = pageSchema.parse(json);
  return {
    total: p.total,
    page: p.page,
    pageSize: p.page_size,
    pageCount: Math.max(1, Math.ceil(p.total / p.page_size)),
    entries: p.entries.map((e) => ({
      name: e.name,
      level: e.level,
      batch: e.batch,
      memberNo: e.member_no,
      memberSince: e.member_since,
      email: includeContact ? e.email : undefined,
      phone: includeContact ? e.phone : undefined,
      custom: e.custom ?? [],
    })),
    levels: p.levels,
    batches: p.batches,
  };
}

/** "Showing 25–48 of 60 members" style summary. */
export function describeDirectoryResults(page: DirectoryPage): string {
  if (page.total === 0) return "No members found";
  const first = (page.page - 1) * page.pageSize + 1;
  const last = Math.min(page.total, first + page.entries.length - 1);
  const noun = page.total === 1 ? "member" : "members";
  if (page.entries.length === 0) return `${page.total} ${noun}`;
  return first === 1 && last === page.total ? `${page.total} ${noun}` : `Showing ${first}–${last} of ${page.total} ${noun}`;
}
