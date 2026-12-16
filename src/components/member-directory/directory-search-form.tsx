import { FilterBar } from "@/components/list";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import {
  DIRECTORY_SEARCH_MAX_LENGTH,
  hasDirectoryFilters,
  type DirectoryPage,
  type DirectoryQuery,
} from "@/lib/domain/member-directory";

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
    <FilterBar action={action} label="Search the member directory" clearHref={hasDirectoryFilters(query) ? action : null}>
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
        <NativeSelect id="directory-level" name="level" defaultValue={query.levelId ?? ""} className="h-11 sm:h-9">
          <option value="">All levels</option>
          {levelOptions.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </NativeSelect>
      </div>
      <div className="space-y-2">
        <Label htmlFor="directory-batch">Batch</Label>
        <NativeSelect id="directory-batch" name="batch" defaultValue={query.batch} className="h-11 sm:h-9">
          <option value="">All batches</option>
          {batchOptions.map((b) => (
            <option key={b} value={b}>
              {b}
            </option>
          ))}
        </NativeSelect>
      </div>
    </FilterBar>
  );
}
