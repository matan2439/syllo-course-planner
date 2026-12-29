'use client'

import BrandLogo from '../shell/components/BrandLogo'
import LanguageSwitcher from '../locale/LanguageSwitcher'
import { useLocale } from '../locale/LocaleProvider'
import PricingDisclosures from './PricingDisclosures'

const OFFERS = [
  {
    tier: 'basic', he: 'בסיס', en: 'Basic', units: 10, target: '9.99',
    focusHe: 'בחירת קורסים', focusEn: 'Choose courses',
    includesHe: ['ייעוץ על קורסים', 'השוואת קורסים'], includesEn: ['Course advice', 'Compare courses'],
  },
  {
    tier: 'semester', he: 'סמסטר', en: 'Semester', units: 20, target: '15.99',
    focusHe: 'תכנון הסמסטר שלי', focusEn: 'Plan my semester',
    inheritedHe: 'כל מה שבבסיס, וגם:', inheritedEn: 'Everything in Basic, plus:',
    includesHe: ['תכנון סמסטר מותאם אישית', 'חלופות ושיפורים לתכנון'], includesEn: ['Personalized semester planning', 'Alternatives and refinements'],
  },
  {
    tier: 'degree', he: 'תואר', en: 'Degree', units: 30, target: '21.99',
    focusHe: 'מבט רחב על התואר', focusEn: 'See the bigger picture',
    inheritedHe: 'כל מה שבסמסטר, וגם:', inheritedEn: 'Everything in Semester, plus:',
    includesHe: ['תכנון למספר סמסטרים במסלולים נתמכים', 'בחינת מסלולים ותרחישים נתמכים'],
    includesEn: ['Multi-semester planning for supported programs', 'Supported pathway and scenario analysis'],
  },
] as const

/** Non-interactive mock: proposed entitlements and prices are NOT merchant products.
 * Never render via an active commerce route or connect this to checkout. */
export default function PricingProposalReview() {
  const { t, dir } = useLocale()
  return (
    <main dir={dir} className="mx-auto min-h-screen max-w-5xl space-y-6 px-4 pb-12 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-3 py-4">
        <BrandLogo size={26} />
        <LanguageSwitcher />
      </header>

      <section aria-labelledby="proposal-heading" className="space-y-2">
        <p role="status" className="inline-flex rounded-full border border-[var(--border)] bg-[var(--surface-2)] px-3 py-1 text-xs font-bold text-[var(--text)]">
          {t('טיוטה · לא זמינה לרכישה', 'DRAFT · NOT AVAILABLE')}
        </p>
        <h1 id="proposal-heading" className="text-2xl font-bold tracking-tight sm:text-3xl">{t('בחרו מה תרצו לתכנן', 'Choose what you want to plan')}</h1>
        <p className="max-w-prose text-sm text-[var(--text-muted)]">{t('הצעת עיצוב בלבד. המחירים, יחידות השימוש והאפשרויות טרם אושרו להשקה.', 'Design proposal only. Prices, usage allowances and features are not yet approved for launch.')}</p>
      </section>

      <section aria-label={t('כלים בחינם', 'Free tools')} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 text-sm">
        <h2 className="font-bold">{t('חינם · תכנון ידני', 'Free · manual planning')}</h2>
        <p className="mt-1 text-[var(--text-muted)]">{t('מתכנן תואר, מאגר קורסים, מערכת שבועית ובחינות – לפי המידע הזמין.', 'Degree planner, course catalog, weekly timetable and exams — where data is available.')}</p>
      </section>

      <section aria-labelledby="proposed-packages" className="space-y-3">
        <h2 id="proposed-packages" className="text-lg font-bold">{t('חבילות AI מוצעות', 'Proposed AI packages')}</h2>
        <p className="text-sm text-[var(--text-muted)]">{t('רכישה אחת מראש לכל חבילה. אין מנוי מתחדש או חיוב נפרד לכל פעולה.', 'One upfront purchase per package. No recurring subscription or separate checkout for each action.')}</p>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3" data-testid="proposed-package-grid">
          {OFFERS.map(offer => {
            const recommended = offer.tier === 'semester'
            return <article
              key={offer.tier}
              aria-labelledby={`proposal-${offer.tier}`}
              className={`relative flex min-w-0 flex-col gap-3 rounded-2xl border bg-[var(--surface)] p-4 ${recommended ? 'border-[var(--purple)] ring-2 ring-[var(--purple)]/25' : 'border-[var(--border)]'}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id={`proposal-${offer.tier}`} className="text-lg font-bold">{t(offer.he, offer.en)}</h3>
                {recommended && <span className="rounded-full bg-[var(--purple)]/15 px-2.5 py-1 text-xs font-semibold text-[var(--text)]">{t('מומלץ לתכנון סמסטר', 'Recommended for a semester')}</span>}
              </div>
              <p className="text-sm font-medium text-[var(--text-muted)]">{t(offer.focusHe, offer.focusEn)}</p>
              <div className="rounded-xl border border-[var(--border)] p-3">
                <p className="text-xs text-[var(--text-muted)]">{t('מחיר יעד חד־פעמי · USD', 'Indicative target price · one-time USD')}</p>
                <p className="text-3xl font-bold tracking-tight text-[var(--purple)]"><bdi dir="ltr">${offer.target}</bdi></p>
                <p className="mt-2 text-sm font-semibold">{t(`${offer.units} יחידות שימוש מוצעות`, `${offer.units} proposed usage units`)}</p>
              </div>
              {'inheritedHe' in offer && <p className="text-xs font-semibold text-[var(--text-muted)]">{t(offer.inheritedHe, offer.inheritedEn)}</p>}
              <ul className="space-y-2 text-sm">
                {offer.includesHe.map((label, i) => <li key={label} className="flex items-start gap-2">
                  <span aria-hidden="true" className="mt-0.5 font-bold text-[var(--purple)]">✓</span>
                  <span>{t(label, offer.includesEn[i])}</span>
                </li>)}
              </ul>
              <p className="mt-auto rounded-lg border border-dashed border-[var(--border)] p-2 text-center text-xs font-medium text-[var(--text-muted)]">{t('לא זמין לרכישה', 'Not available to buy')}</p>
            </article>
          })}
        </div>
        <p className="max-w-prose text-xs leading-relaxed text-[var(--text-muted)]">{t(
          'יחידות מוגבלות, לא שימוש ללא הגבלה או טוקנים. פעולות שונות עשויות לצרוך מספר שונה של יחידות; הכללים והתמיכה בתכונות יאומתו לפני ההשקה. אין הבטחת מספר תוכניות או תוצאה.',
          'Limited usage units, not unlimited use or tokens. Different actions may use different amounts; rules and supported features will be verified before launch. No guaranteed number of plans or outcomes.',
        )}</p>
      </section>

      <aside className="space-y-3 border-t border-[var(--border)] pt-5" aria-label={t('גילוי נאות קיים', 'Existing service disclosures')}>
        <p className="text-xs font-semibold text-[var(--text-muted)]">{t('כללי השירות לחבילות הקיימות (לא הגדרת יחידות השימוש המוצעות)', 'Current package disclosures (not the proposed usage rules)')}</p>
        <PricingDisclosures />
      </aside>
    </main>
  )
}
