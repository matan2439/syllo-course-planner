'use client'

import Link from 'next/link'
import { useEffect, useState, type FormEvent } from 'react'
import ProductShell from '../../features/shell/components/ProductShell'
import { useLocale } from '../../features/locale/LocaleProvider'
import { PUBLIC_SITE } from '../../lib/public-site'
import {
  validateWaitlistInput,
  WAITLIST_LIMITS,
  type WaitlistField,
} from '../../../shared/waitlist'

/** Suggestions only — the field stays free text for any institution/degree. */
const UNIVERSITY_SUGGESTIONS = {
  he: [
    'אוניברסיטת תל אביב',
    'הטכניון',
    'האוניברסיטה העברית בירושלים',
    'אוניברסיטת בן-גוריון בנגב',
    'אוניברסיטת חיפה',
    'אוניברסיטת בר-אילן',
    'אוניברסיטת אריאל בשומרון',
    'האוניברסיטה הפתוחה',
    'מכללת אפקה',
    'מכללת שנקר',
    'המרכז האקדמי רופין',
    'המכללה האקדמית תל אביב-יפו',
  ],
  en: [
    'Tel Aviv University',
    'Technion',
    'The Hebrew University of Jerusalem',
    'Ben-Gurion University of the Negev',
    'University of Haifa',
    'Bar-Ilan University',
    'Ariel University',
    'The Open University of Israel',
    'Afeka College',
    'Shenkar College',
    'Ruppin Academic Center',
    'The Academic College of Tel Aviv-Yaffo',
  ],
} as const

type Status = 'idle' | 'sending' | 'success' | 'already' | 'unavailable' | 'error'

const FIELD_CLASS =
  'w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--purple)]'

export default function WaitlistClient() {
  const { t, locale } = useLocale()
  const [email, setEmail] = useState('')
  const [university, setUniversity] = useState('')
  const [degree, setDegree] = useState('')
  const [consent, setConsent] = useState(false)
  const [website, setWebsite] = useState('') // honeypot — humans never see/fill it
  const [errors, setErrors] = useState<Partial<Record<WaitlistField, string>>>({})
  const [status, setStatus] = useState<Status>('idle')

  // Optional prefill from links like /waitlist?university=…&degree=…
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const preUniversity = params.get('university')?.slice(0, WAITLIST_LIMITS.universityMax)
    const preDegree = params.get('degree')?.slice(0, WAITLIST_LIMITS.degreeMax)
    if (preUniversity) setUniversity(preUniversity)
    if (preDegree) setDegree(preDegree)
  }, [])

  const fieldError = (field: WaitlistField, code: string | undefined): string | undefined => {
    if (!code) return undefined
    if (field === 'consent') {
      return t('צריך לאשר את ההסכמה כדי להירשם.', 'Please tick the consent box to register.')
    }
    if (code === 'required') return t('שדה חובה.', 'This field is required.')
    if (code === 'too_long') return t('הטקסט ארוך מדי.', 'That text is too long.')
    return field === 'email'
      ? t('כתובת האימייל לא נראית תקינה.', 'That email address does not look valid.')
      : t('הערך לא תקין — בלי קישורים.', 'That value is not valid — no links, please.')
  }

  const consentText = t(
    'אני מסכים/ה ש־Syllo תשמור את האימייל, האוניברסיטה והתואר שציינתי, ותשלח לי עדכון כשהתואר ייפתח או עדכון מהותי על הזמינות שלו. בלי ספאם ובלי מכירת מידע — ואפשר לבקש מחיקה בכל עת.',
    'I agree that Syllo may store my email, university and degree as entered, and send me an update when the degree opens or a material availability update. No spam, no selling my data — and I can ask for deletion at any time.',
  )

  // Honest fallback while storage is not open yet: the student sends the
  // same details by email themselves; nothing is saved behind their back.
  const mailtoHref = (() => {
    const subject = t(
      `הרשמה מוקדמת ל־Syllo: ${degree || 'תואר חדש'} — ${university || ''}`.trim(),
      `Syllo waitlist: ${degree || 'new degree'} — ${university || ''}`.trim(),
    )
    const body = [
      t(`אוניברסיטה: ${university}`, `University: ${university}`),
      t(`תואר: ${degree}`, `Degree: ${degree}`),
      t(`אימייל לעדכון: ${email}`, `Email for the update: ${email}`),
      '',
      consentText,
    ].join('\n')
    return `mailto:${PUBLIC_SITE.supportEmail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
  })()

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    const input = { email, university, degree, consent, locale, source: 'waitlist_page', website }
    const validation = validateWaitlistInput(input)
    if (!validation.ok) {
      setErrors(
        Object.fromEntries(
          Object.entries(validation.errors).map(([field, code]) => [
            field,
            fieldError(field as WaitlistField, code),
          ]),
        ),
      )
      setStatus('idle')
      return
    }
    setErrors({})
    setStatus('sending')
    try {
      const response = await fetch('/api/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      })
      const body = (await response.json().catch(() => null)) as
        | { ok?: boolean; already_registered?: boolean; error?: string; errors?: Record<string, string> }
        | null
      if (response.ok && body?.ok) {
        setStatus(body.already_registered ? 'already' : 'success')
      } else if (response.status === 400 && body?.errors) {
        setErrors(
          Object.fromEntries(
            Object.entries(body.errors).map(([field, code]) => [
              field,
              fieldError(field as WaitlistField, code),
            ]),
          ),
        )
        setStatus('idle')
      } else if (response.status === 503) {
        setStatus('unavailable')
      } else {
        setStatus('error')
      }
    } catch {
      setStatus('error')
    }
  }

  const done = status === 'success' || status === 'already'

  return (
    <ProductShell
      title={t('הרשמה מוקדמת', 'Join the waitlist')}
      subtitle={t(
        'האוניברסיטה או התואר שלכם עדיין לא ב־Syllo? ספרו לנו מה להוסיף, ונעדכן כשהתואר ייפתח.',
        'Your university or degree is not in Syllo yet? Tell us what to add, and we will let you know when it opens.',
      )}
      width="narrow"
    >
      <div className="mx-auto max-w-2xl">
        {done ? (
          <section
            role="status"
            className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-sm leading-relaxed sm:p-8"
          >
            <h2 className="text-base font-bold">
              {status === 'already'
                ? t('כבר רשומים — תודה!', 'You are already on the list — thanks!')
                : t('נרשמתם בהצלחה — תודה!', 'You are on the list — thanks!')}
            </h2>
            <p className="mt-2 text-[var(--text-muted)]">
              {t(
                `נשלח עדכון ל־${email} כשהתואר ${degree} ב${university} ייפתח ב־Syllo. עד אז לא נשלח ספאם.`,
                `We will email ${email} when ${degree} at ${university} opens in Syllo. No spam until then.`,
              )}
            </p>
            <p className="mt-4">
              <Link href="/programs" className="font-medium text-[var(--purple)] underline underline-offset-4">
                {t('בינתיים, לתארים שכבר פתוחים ←', 'Meanwhile, see the degrees already open →')}
              </Link>
            </p>
          </section>
        ) : (
          <form
            onSubmit={onSubmit}
            noValidate
            className="space-y-5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-sm sm:p-8"
          >
            <div className="space-y-1.5">
              <label htmlFor="waitlist-university" className="block font-semibold">
                {t('אוניברסיטה / מוסד לימודים', 'University / institution')}
              </label>
              <input
                id="waitlist-university"
                name="university"
                type="text"
                autoComplete="organization"
                list="waitlist-universities"
                maxLength={WAITLIST_LIMITS.universityMax}
                required
                value={university}
                onChange={(event) => setUniversity(event.target.value)}
                aria-invalid={Boolean(errors.university)}
                aria-describedby={errors.university ? 'waitlist-university-error' : undefined}
                placeholder={t('למשל: הטכניון', 'e.g. Technion')}
                className={FIELD_CLASS}
              />
              <datalist id="waitlist-universities">
                {UNIVERSITY_SUGGESTIONS[locale].map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
              {errors.university && (
                <p id="waitlist-university-error" role="alert" className="text-xs text-red-600 dark:text-red-400">
                  {errors.university}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="waitlist-degree" className="block font-semibold">
                {t('תואר / תוכנית לימודים', 'Degree / program')}
              </label>
              <input
                id="waitlist-degree"
                name="degree"
                type="text"
                maxLength={WAITLIST_LIMITS.degreeMax}
                required
                value={degree}
                onChange={(event) => setDegree(event.target.value)}
                aria-invalid={Boolean(errors.degree)}
                aria-describedby={errors.degree ? 'waitlist-degree-error' : undefined}
                placeholder={t('למשל: הנדסת חשמל', 'e.g. Electrical Engineering')}
                className={FIELD_CLASS}
              />
              {errors.degree && (
                <p id="waitlist-degree-error" role="alert" className="text-xs text-red-600 dark:text-red-400">
                  {errors.degree}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="waitlist-email" className="block font-semibold">
                {t('אימייל לעדכון', 'Email for the update')}
              </label>
              <input
                id="waitlist-email"
                name="email"
                type="email"
                autoComplete="email"
                dir="ltr"
                maxLength={WAITLIST_LIMITS.emailMax}
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                aria-invalid={Boolean(errors.email)}
                aria-describedby={errors.email ? 'waitlist-email-error' : undefined}
                placeholder="you@example.com"
                className={`${FIELD_CLASS} text-start`}
              />
              {errors.email && (
                <p id="waitlist-email-error" role="alert" className="text-xs text-red-600 dark:text-red-400">
                  {errors.email}
                </p>
              )}
            </div>

            {/* Honeypot: hidden from people, tempting to bots. */}
            <div aria-hidden="true" className="absolute -left-[9999px] top-auto h-px w-px overflow-hidden">
              <label>
                Website
                <input
                  name="website"
                  type="text"
                  tabIndex={-1}
                  autoComplete="off"
                  value={website}
                  onChange={(event) => setWebsite(event.target.value)}
                />
              </label>
            </div>

            <div className="space-y-1.5">
              <label className="flex cursor-pointer items-start gap-2.5 leading-relaxed">
                <input
                  type="checkbox"
                  checked={consent}
                  onChange={(event) => setConsent(event.target.checked)}
                  aria-invalid={Boolean(errors.consent)}
                  aria-describedby={errors.consent ? 'waitlist-consent-error' : undefined}
                  className="mt-1 h-4 w-4 shrink-0 accent-[var(--purple)]"
                />
                <span>{consentText}</span>
              </label>
              {errors.consent && (
                <p id="waitlist-consent-error" role="alert" className="text-xs text-red-600 dark:text-red-400">
                  {errors.consent}
                </p>
              )}
              <p className="text-xs text-[var(--text-muted)]">
                {t('פרטים נוספים ב', 'More detail in the ')}
                <Link href="/privacy" className="text-[var(--purple)] underline underline-offset-4">
                  {t('מדיניות הפרטיות', 'privacy policy')}
                </Link>
                {t(
                  '. למחיקה מהרשימה אפשר לפנות בכל עת דרך ',
                  '. To be removed from the list, contact us any time via the ',
                )}
                <Link href="/contact" className="text-[var(--purple)] underline underline-offset-4">
                  {t('עמוד יצירת הקשר', 'contact page')}
                </Link>
                .
              </p>
            </div>

            {status === 'unavailable' && (
              <div role="alert" className="space-y-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 leading-relaxed">
                <p>
                  {t(
                    'השמירה באתר עדיין לא פתוחה, אז ההרשמה לא נשמרה. אפשר לשלוח את אותם פרטים במייל — נרשום אתכם ידנית ונעדכן כשהתואר ייפתח.',
                    'Saving on the site is not open yet, so your signup was not stored. You can send the same details by email instead — we will add you manually and update you when the degree opens.',
                  )}
                </p>
                <a
                  href={mailtoHref}
                  className="inline-block rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 font-semibold text-[var(--purple)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--purple)]"
                >
                  {t('שליחה במייל במקום', 'Send by email instead')}
                </a>
              </div>
            )}
            {status === 'error' && (
              <p role="alert" className="rounded-xl border border-red-500/40 bg-red-500/10 p-4 leading-relaxed">
                {t(
                  'משהו השתבש וההרשמה לא נשמרה. נסו שוב בעוד רגע, או כתבו לנו דרך עמוד יצירת הקשר.',
                  'Something went wrong and your signup was not stored. Please try again in a moment, or reach us via the contact page.',
                )}
              </p>
            )}

            <button
              type="submit"
              disabled={status === 'sending'}
              className="w-full rounded-full bg-[var(--purple)] px-5 py-3 font-semibold text-white transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--purple)] disabled:cursor-wait disabled:opacity-60 sm:w-auto"
            >
              {status === 'sending'
                ? t('שולחים…', 'Sending…')
                : t('הרשמה מוקדמת', 'Join the waitlist')}
            </button>
          </form>
        )}
      </div>
    </ProductShell>
  )
}
