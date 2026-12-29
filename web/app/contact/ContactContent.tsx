'use client'

import Link from 'next/link'
import { PUBLIC_SITE } from '../../lib/public-site'
import { useLocale } from '../../features/locale/LocaleProvider'

export default function ContactContent() {
 const { t } = useLocale()
 return (
      <div className="max-w-2xl space-y-8 text-sm leading-relaxed">
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 sm:p-8">
          <h2 className="text-base font-bold">{t('כתבו לנו', 'Email us')}</h2>
          <p className="mt-2 text-[var(--text-muted)]">{t('אפשר לפנות באימייל לתמיכה ב־Syllo. כדי שנוכל לעזור, תארו את השאלה ואת העמוד שבו נתקלתם בבעיה.', 'Email Syllo support. Include your question and the affected page.')}</p>
          <a href={`mailto:${PUBLIC_SITE.supportEmail}`} className="mt-5 inline-block break-all text-lg font-semibold text-[var(--purple)] underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--purple)]"><bdi>{PUBLIC_SITE.supportEmail}</bdi></a>
          <p className="mt-5 text-xs text-[var(--text-muted)]">{t('אל תשלחו סיסמאות, מספרי כרטיס אשראי או תעודות זהות.', 'Do not send passwords, card numbers or identity documents.')}</p>
        </section>
        <section className="space-y-2">
          <h2 className="text-base font-bold">{t('בקשות פרטיות ובירורי חיוב', 'Privacy and billing requests')}</h2>
          <p>{t('לבקשת גישה למידע, תיקון או מחיקה, ציינו את הבקשה ואת כתובת האימייל של החשבון. מידע נוסף ב', 'For access, correction or deletion requests, include the request and account email. See the ')}<Link href="/privacy" className="text-[var(--purple)] underline underline-offset-4">{t('מדיניות הפרטיות', 'privacy policy')}</Link>.</p>
          <p>{t('לבירור רכישה ציינו את מזהה העסקה, ללא פרטי כרטיס. להחזר עיינו ב', 'For purchase questions, include the transaction ID, not card details. See the ')}<Link href="/refund-policy" className="text-[var(--purple)] underline underline-offset-4">{t('מדיניות ההחזרים', 'refund policy')}</Link>.</p>
        </section>
        <section className="space-y-2 border-t border-[var(--border)] pt-6">
          <h2 className="text-base font-bold">{t('מפעיל השירות', 'Service operator')}</h2>
          <p>{PUBLIC_SITE.operatorName} — {t(PUBLIC_SITE.operatorType, 'Sole trader')}, {t('ישראל', 'Israel')}.</p>
          <p className="text-[var(--text-muted)]">{t('Syllo הוא כלי עצמאי לתכנון לימודים ואינו אתר רשמי של אוניברסיטת תל אביב.', 'Syllo is an independent planning tool, not an official Tel Aviv University website.')}</p>
        </section>
      </div>
 )
}
