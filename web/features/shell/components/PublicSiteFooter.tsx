'use client'

import Link from 'next/link'
import { useLocale } from '../../locale/LocaleProvider'

const LINKS = [
  { href: '/product', label: 'המוצר / Product', short: 'על המוצר', en: 'Product' },
  { href: '/pricing', label: 'חבילות ומחירים / Pricing', short: 'מחירים', en: 'Plans and pricing' },
  { href: '/terms', label: 'תנאי שימוש / Terms', short: 'תנאי שימוש', en: 'Terms of use' },
  { href: '/privacy', label: 'מדיניות פרטיות / Privacy', short: 'פרטיות', en: 'Privacy policy' },
  { href: '/refund-policy', label: 'מדיניות החזרים / Refunds', short: 'החזרים', en: 'Refund policy' },
  { href: '/contact', label: 'יצירת קשר', short: 'יצירת קשר', en: 'Contact' },
  { href: '/waitlist', label: 'הרשמה מוקדמת לתואר חדש', short: 'הרשמה מוקדמת', en: 'Degree waitlist' },
] as const

export default function PublicSiteFooter({ compact = false }: { compact?: boolean }) {
  const { t } = useLocale()
  return (
    <footer className={`mt-auto border-t border-[var(--border)] px-4 text-center text-xs text-[var(--text-muted)] ${compact ? 'py-3 sm:py-4' : 'py-6'}`}>
      <nav aria-label={t('מידע על השירות', 'Service information')} className={`mx-auto max-w-4xl items-center justify-center gap-x-4 ${compact ? 'grid grid-cols-3 gap-y-0 sm:flex sm:flex-wrap' : 'flex flex-wrap gap-y-3'}`}>
        {LINKS.map(({ href, label, short, en }) => (
          <Link key={href} href={href} className={`text-[var(--text)] underline underline-offset-4 hover:text-[var(--purple)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--purple)] ${compact ? 'inline-flex min-h-11 items-center justify-center' : ''}`}>
            {t(compact ? short : label, en)}
          </Link>
        ))}
      </nav>
      <p className={compact ? 'mt-1 text-[11px]' : 'mt-4'}>{t('Syllo — כלי עצמאי לתכנון לימודים, ללא זיקה רשמית לאוניברסיטת תל אביב.', 'Syllo — an independent academic planning tool, with no official affiliation with Tel Aviv University.')}</p>
    </footer>
  )
}
