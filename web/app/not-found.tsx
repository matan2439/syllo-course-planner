import Link from 'next/link'

export const metadata = { title: 'הדף לא נמצא — Syllo' }

// Hebrew 404 for unknown routes and for programs whose planner board does
// not ship yet (planner calls notFound()). Root layout already sets
// lang="he" dir="rtl"; dir is repeated so the page stands on its own.
export default function NotFound() {
  return (
    <main
      dir="rtl"
      className="flex min-h-screen flex-col items-center justify-center px-6 text-center"
    >
      <p className="text-sm font-medium text-[var(--text-muted)]">404</p>
      <h1 className="mt-2 text-2xl font-bold tracking-tight">הדף לא נמצא</h1>
      <p className="mt-3 max-w-md text-base leading-relaxed text-[var(--text-muted)]">
        ייתכן שהקישור שגוי, או שהתוכנית שחיפשת עדיין אינה זמינה ב-Syllo.
        אפשר לחזור לדף הבית או לבחור תוכנית מהרשימה.
      </p>
      <div className="mt-7 flex flex-col items-center gap-4">
        <Link
          href="/programs"
          className="inline-block rounded-full bg-[var(--purple-strong)] px-8 py-3.5 text-base font-semibold text-white shadow-[var(--shadow-premium)] transition-transform duration-200 hover:-translate-y-0.5 hover:bg-[var(--purple)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--purple)]"
        >
          בחירת תוכנית
        </Link>
        <Link
          href="/"
          className="text-sm text-[var(--text-muted)] transition-colors duration-150 hover:text-[var(--purple)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--purple)]"
        >
          חזרה לדף הבית
        </Link>
      </div>
    </main>
  )
}
