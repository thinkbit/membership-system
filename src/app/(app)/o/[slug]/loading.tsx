/** Shown while any org page (dashboard, levels, setup, settings) loads. */
export default function OrgLoading() {
  return (
    <div role="status" aria-live="polite" className="animate-pulse space-y-6">
      <span className="sr-only">Loading…</span>
      <div className="h-20 rounded-xl bg-muted" />
      <div className="h-8 w-1/3 rounded bg-muted" />
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="h-32 rounded-xl bg-muted" />
        <div className="h-32 rounded-xl bg-muted" />
      </div>
    </div>
  );
}
