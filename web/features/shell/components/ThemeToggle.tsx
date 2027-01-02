'use client'

import { useEffect, useState } from 'react'
import { useLocale } from '../../locale/LocaleProvider'

type Theme = 'light' | 'dark'

function currentTheme(): Theme {
  if (typeof document !== 'undefined' && (document.documentElement.dataset.theme === 'dark' || document.documentElement.dataset.theme === 'light')) {
    return document.documentElement.dataset.theme as Theme
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches) return 'dark'
  return 'light'
}

export default function ThemeToggle() {
  const { t } = useLocale()
  const [theme, setTheme] = useState<Theme>('light')

  useEffect(() => setTheme(currentTheme()), [])

  const toggle = () => {
    const next: Theme = theme === 'dark' ? 'light' : 'dark'
    document.documentElement.dataset.theme = next
    try { localStorage.setItem('tau_theme', next) } catch { /* private browsing can reject storage */ }
    setTheme(next)
  }

  const dark = theme === 'dark'
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={dark ? t('מעבר למצב יום', 'Switch to light mode') : t('מעבר למצב לילה', 'Switch to dark mode')}
      title={dark ? t('מצב יום', 'Light mode') : t('מצב לילה', 'Dark mode')}
      className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text)] shadow-sm transition-colors hover:border-[var(--purple)]/50 hover:text-[var(--purple)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--purple)]"
    >
      {/* Inline SVG, not a sun/moon text glyph: those codepoints are
          missing from the UI font stack and render as an empty rectangle. */}
      {dark ? (
        <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="shrink-0">
          <circle cx="12" cy="12" r="4" fill="currentColor" stroke="none" />
          <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
      ) : (
        <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" fill="currentColor" className="shrink-0">
          <path d="M20.6 14.2A8.5 8.5 0 0 1 9.8 3.4a.6.6 0 0 0-.8-.8 10 10 0 1 0 12.4 12.4.6.6 0 0 0-.8-.8Z" />
        </svg>
      )}
      <span>{dark ? t('יום', 'Light') : t('לילה', 'Dark')}</span>
    </button>
  )
}

/** High-contrast palette, layered over light or dark (tau_contrast → data-contrast, seeded before paint in layout). */
export function ContrastToggle() {
  const { t } = useLocale()
  const [high, setHigh] = useState(false)
  useEffect(() => setHigh(document.documentElement.dataset.contrast === 'high'), [])
  const toggle = () => {
    const next = !high
    if (next) document.documentElement.dataset.contrast = 'high'
    else delete document.documentElement.dataset.contrast
    try { localStorage.setItem('tau_contrast', next ? 'high' : 'normal') } catch { /* private browsing can reject storage */ }
    setHigh(next)
  }
  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={high}
      aria-label={t('ניגודיות גבוהה', 'High contrast')}
      title={t('ניגודיות גבוהה', 'High contrast')}
      className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text)] shadow-sm transition-colors hover:border-[var(--purple)]/50 hover:text-[var(--purple)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--purple)]"
    >
      {/* Inline SVG, not a half-circle text glyph (missing from the font). */}
      <svg aria-hidden="true" viewBox="0 0 24 24" width="14" height="14" className="shrink-0">
        <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2" />
        <path d="M12 3a9 9 0 0 1 0 18Z" fill="currentColor" />
      </svg>
    </button>
  )
}
