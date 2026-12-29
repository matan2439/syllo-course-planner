'use client'

import { useLocale, useLocaleSyncStatus } from './LocaleProvider'

/** Language is independent of the display palette. Keep the choices in one stable order. */
export default function LanguageSwitcher() {
  const { locale, setLocale, t } = useLocale()
  const status = useLocaleSyncStatus()
  const message = status === 'synced' ? t('השפה נשמרה בחשבון.', 'Language saved to your account.')
    : status === 'loading' ? t('טוען שפה…', 'Loading language…')
      : status === 'saving' ? t('שומר שפה…', 'Saving language…')
        : status === 'error' ? t('לא ניתן לסנכרן כרגע. השפה נשמרה במכשיר הזה.', 'Could not sync right now; saved on this device.')
          : t('השפה נשמרה במכשיר.', 'Language saved on this device.')
  return (
    <div className="relative inline-flex shrink-0 items-center" data-language-control>
      <div role="group" aria-label={t('שפת הממשק', 'Interface language')} dir="ltr" className="inline-flex items-center gap-0.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-0.5">
        {(['he', 'en'] as const).map((choice) => (
          <button key={choice} type="button" lang={choice} dir={choice === 'he' ? 'rtl' : 'ltr'}
            aria-pressed={locale === choice} onClick={() => setLocale(choice)}
            className={`min-h-11 min-w-11 rounded-lg px-3 text-xs font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--purple)] ${locale === choice ? 'bg-[var(--purple-strong)] text-white' : 'text-[var(--text-muted)] hover:bg-[var(--surface-2)]'}`}>
            {choice === 'he' ? 'עברית' : 'English'}
          </button>
        ))}
      </div>
      <p role="status" aria-live="polite" className={status === 'error' ? 'absolute end-0 top-full z-50 mt-1 w-48 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2 text-xs text-[var(--text)] shadow-sm' : 'sr-only'}>{message}</p>
    </div>
  )
}
