export default function OrgLandingLoading() {
  return (
    <div role="status" aria-live="polite" className="mx-auto max-w-3xl animate-pulse space-y-8">
      <span className="sr-only">Loading…</span>
      <div className="h-32 rounded-xl bg-muted" />
      <div className="space-y-3">
        <div className="h-6 w-2/3 rounded bg-muted" />
        <div className="h-4 w-full rounded bg-muted" />
        <div className="h-11 w-48 rounded-md bg-muted" />
      </div>
    </div>
  );
}
