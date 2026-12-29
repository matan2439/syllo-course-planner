'use client'

import type { ReactNode } from 'react'
import { useLocale } from './LocaleProvider'

/** Legal content is the actual Hebrew source, not a fabricated reviewed translation. */
export default function OriginalHebrewDocument({ children }: { children: ReactNode }) {
  const { locale } = useLocale()
  return <>
    {locale === 'en' && <p className="mb-4 text-sm text-[var(--text-muted)]" lang="en" dir="ltr">Original legal document in Hebrew. An English version is not available.</p>}
    <div lang="he" dir="rtl">{children}</div>
  </>
}
