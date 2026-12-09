export default function NewOrganizationLoading() {
  return (
    <div role="status" aria-live="polite" className="mx-auto max-w-xl animate-pulse space-y-6">
      <span className="sr-only">Loading…</span>
      <div className="h-6 w-1/3 rounded bg-muted" />
      <div className="h-72 rounded-xl bg-muted" />
    </div>
  );
}
