import Form from "next/form";
import Link from "next/link";
import { Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  DIRECTORY_SEARCH_MAX_LENGTH,
  hasDirectoryFilters,
  type DirectoryPage,
  type DirectoryQuery,
} from "@/lib/domain/member-directory";

const selectClass =
  "h-11 w-full rounded-md border border-input bg-transparent px-3 py-1 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:h-9 md:text-sm dark:bg-input/30";

type Props = {
  /** The page's own path: the form is a GET to it, so searches are links that can be shared. */
  action: string;
  query: DirectoryQuery;
  /** Filter choices from the directory itself: only levels and batches some member shows. */
  levels: DirectoryPage["levels"];
  batches: DirectoryPage["batches"];
};

/** Search by name and filter by level or batch (MEM-08-5). Paging restarts at 1 on every search. */
export function DirectorySearchForm({ action, query, levels, batches }: Props) {
  // Keep a filter in the list even if no member shows it any more, so the form reflects the URL.
  const levelOptions =
    query.levelId && !levels.some((l) => l.id === query.levelId)
      ? [...levels, { id: query.levelId, name: "Selected level" }]
      : levels;
  const batchOptions = query.batch && !batches.includes(query.batch) ? [...batches, query.batch] : batches;

  return (
    <Form
      action={action}
      role="search"
      aria-label="Search the member directory"
      className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]"
    >
      <div className="space-y-2 sm:col-span-2 lg:col-span-1">
        <Label htmlFor="directory-q">Name</Label>
        <Input
          id="directory-q"
          name="q"
          type="search"
          defaultValue={query.search}
          maxLength={DIRECTORY_SEARCH_MAX_LENGTH}
          placeholder="Search by name"
          autoComplete="off"
          className="h-11 sm:h-9"
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="directory-level">Level</Label>
        <select id="directory-level" name="level" defaultValue={query.levelId ?? ""} className={selectClass}>
          <option value="">All levels</option>
          {levelOptions.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-2">
        <Label htmlFor="directory-batch">Batch</Label>
        <select id="directory-batch" name="batch" defaultValue={query.batch} className={selectClass}>
          <option value="">All batches</option>
          {batchOptions.map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
        </select>
      </div>
      <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-1">
        <Button type="submit" className="h-11 flex-1 sm:h-9 lg:flex-none">
          <Search aria-hidden="true" />
          Search
        </Button>
        {hasDirectoryFilters(query) && (
          <Button asChild variant="ghost" className="h-11 sm:h-9">
            <Link href={action}>Clear</Link>
          </Button>
        )}
      </div>
    </Form>
  );
}
