/**
 * Instant skeleton while the planner's board data loads on the server.
 * Without a loading boundary a tap on "planner" appears to do nothing for
 * seconds on a phone; this paints immediately and is replaced by the board.
 */
export default function PlannerLoading() {
  return (
    <div dir="rtl" role="status" aria-busy="true" aria-label="טוען את מרחב התכנון" className="mx-auto max-w-[1680px] px-4 py-6 sm:px-6">
      <p className="mb-4 text-sm font-semibold text-[var(--text-muted)]">טוען את מרחב התכנון…</p>
      <div aria-hidden="true" className="flex flex-col gap-4">
        <div className="h-12 animate-pulse rounded-2xl border border-[var(--border)] bg-[var(--surface)]" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-64 animate-pulse rounded-2xl border border-[var(--border)] bg-[var(--surface)]" />
          ))}
        </div>
      </div>
    </div>
  )
}
