/** Instant feedback on navigation instead of a frozen previous page. */
export default function Loading() {
  return (
    <div dir="rtl" role="status" aria-busy="true" aria-label="טוען" className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <p className="mb-4 text-sm font-semibold text-[var(--text-muted)]">טוען…</p>
      <div aria-hidden="true" className="flex flex-col gap-3">
        <div className="h-8 w-56 animate-pulse rounded-xl border border-[var(--border)] bg-[var(--surface)]" />
        <div className="h-40 animate-pulse rounded-2xl border border-[var(--border)] bg-[var(--surface)]" />
        <div className="h-40 animate-pulse rounded-2xl border border-[var(--border)] bg-[var(--surface)]" />
      </div>
    </div>
  )
}
