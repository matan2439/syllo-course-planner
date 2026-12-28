'use client'
import { useLocale } from '../features/locale/LocaleProvider'

/** Instant feedback on navigation instead of a frozen previous page. */
export default function Loading() {
  const { t, dir } = useLocale()
  return (
    <div dir={dir} role="status" aria-busy="true" aria-label={t('טוען', 'Loading')} className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
      <p className="mb-4 text-sm font-semibold text-[var(--text-muted)]">{t('טוען…', 'Loading…')}</p>
      <div aria-hidden="true" className="flex flex-col gap-3">
        <div className="h-8 w-56 animate-pulse rounded-xl border border-[var(--border)] bg-[var(--surface)]" />
        <div className="h-40 animate-pulse rounded-2xl border border-[var(--border)] bg-[var(--surface)]" />
        <div className="h-40 animate-pulse rounded-2xl border border-[var(--border)] bg-[var(--surface)]" />
      </div>
    </div>
  )
}
