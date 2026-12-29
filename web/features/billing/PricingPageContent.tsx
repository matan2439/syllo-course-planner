'use client'

import Link from 'next/link'
import ProductShell from '../shell/components/ProductShell'
import PricingPurchasePanel from './PricingPurchasePanel'
import { useLocale } from '../locale/LocaleProvider'

/** Localized information and disclosures, not checkout or a purchase commitment. */
export default function PricingPageContent() {
  const { t } = useLocale()
  return (
    <ProductShell title={t('חבילות ומחירים','Plans and pricing')} width="narrow">
      <div className="space-y-6">
        <PricingPurchasePanel />
        <section className="max-w-2xl space-y-2 text-sm leading-relaxed" aria-labelledby="uses-heading">
          <h2 id="uses-heading" className="font-bold">{t('מה נחשב שימוש?', 'What counts as one use?')}</h2>
          <p>{t('Syllo היא תוכנה לתכנון לימודים בדפדפן. תשובת AI שנמסרה ביישום או הצעת תכנון שנמסרה נחשבת שימוש אחד; שיחה יכולה לצרוך כמה שימושים.','Syllo is browser-based academic planning software. One delivered AI answer or study-plan proposal in the app counts as one use; a conversation can use several.')}</p>
          <p className="text-[var(--text-muted)]">{t('אלה יחידות שירות של Syllo, לא טוקנים של ספק מודל. אין התחייבות למנוי או לחיוב מתחדש. המחיר הסופי, המטבע והמיסים יוצגו לפני התשלום.','These are Syllo service units, not model-provider tokens. No subscription or recurring billing commitment. Final price, currency and taxes are shown before payment.')}</p>
        </section>
        <section className="max-w-2xl space-y-2 text-sm leading-relaxed" aria-labelledby="planning-heading">
          <h2 id="planning-heading" className="font-bold">{t('החלטות לימודים נשארות בידיים שלכם','Academic decisions are yours')}</h2>
          <p>{t('העוזר עשוי לטעות ואינו מחליף את הידיעון והגורמים המוסמכים באוניברסיטה. אין התחייבות לקבלה לקורס, לעמידה בדרישות התואר או לציון.','The assistant may make mistakes and does not replace the official handbook or university authorities. No course admission, degree-requirement fulfillment or grade is guaranteed.')}</p>
          <nav aria-label={t('מידע על השירות','Service information')} className="flex flex-wrap gap-x-4">
            <Link href="/product" className="inline-flex min-h-11 items-center text-[var(--purple)] underline underline-offset-4">{t('על המוצר','How the software works')}</Link>
            <Link href="/refund-policy" className="inline-flex min-h-11 items-center text-[var(--purple)] underline underline-offset-4">{t('ביטולים והחזרים','Refund policy')}</Link>
            <Link href="/contact" className="inline-flex min-h-11 items-center text-[var(--purple)] underline underline-offset-4">{t('יצירת קשר','Contact us')}</Link>
          </nav>
        </section>
      </div>
    </ProductShell>
  )
}
