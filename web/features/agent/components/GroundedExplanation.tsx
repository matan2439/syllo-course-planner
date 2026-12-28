'use client'

import { useLocale } from '../../locale/LocaleProvider'

/**
 * K9C — the evidence-backed explanation for the selected proposal.
 *
 * Renders ONLY what the server actually grounded: which confirmed preference
 * influenced ranking, which course feature supported it, and the official source
 * and academic year behind that feature. Source detail sits behind a disclosure,
 * so the default view stays a single factual sentence.
 *
 * It states nothing the evidence does not support — no "better course", no
 * "easier", no workload claim, no career claim — and it never reads missing
 * evidence as proof that a course has no laboratory. Coverage limits are
 * disclosed as limits.
 *
 * Accessibility: a real <button> toggle with aria-expanded/aria-controls, a
 * labelled region, visible focus, and meaning carried by TEXT (never colour
 * alone). RTL comes from the page. No motion is introduced — this is a
 * frequently-read status surface, and per the frequency rule a disclosure the
 * user opens repeatedly should not animate.
 */
import { useId, useState } from 'react'

function officialSourceHost(sourceRef: string): string | null {
  try {
    const url = new URL(sourceRef)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.hostname : null
  } catch {
    return null
  }
}

export default function GroundedExplanation({
  explanationHe,
  sources = [],
  coverage,
  objectiveKind = 'delivery',
}: {
  explanationHe?: string
  sources?: Array<{ courseId: string; sourceRef: string; academicYear: number | string }>
  coverage?: { coveredCourseCount: number; requestedCourseCount: number; unknownCourseIds: string[] }
  /**
   * W3 — which grounded objective actually applied. The coverage limitation
   * must describe the fact that was MISSING: for delivery that is the teaching
   * mode, for topic alignment it is the official content statement. Saying
   * "no laboratory" about a content-ranked plan would describe the wrong fact.
   */
  objectiveKind?: 'delivery' | 'topic'
}) {
  const { t } = useLocale()
  const [open, setOpen] = useState(false)
  const regionId = useId()

  // No grounded objective applied ⇒ render nothing at all, rather than an
  // empty-looking claim.
  if (!explanationHe) return null

  return (
    <section className="text-sm" aria-label={t('הסבר על ההעדפה שהשפיעה על הבחירה', 'Explanation of the preference that influenced the choice')}>
      <p className="text-[var(--text)]">{explanationHe}</p>

      {(sources.length > 0 || coverage) && (
        <>
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-controls={regionId}
            className="mt-1 rounded-md px-2 py-1 text-[var(--purple-strong)] underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--purple)]"
          >
            {open ? t('הסתר מקורות', 'Hide sources') : t('הצג מקורות', 'Show sources')}
          </button>

          {open && (
            <div id={regionId} role="region" aria-label={t('מקורות רשמיים', 'Official sources')} className="mt-2 flex flex-col gap-2">
              {sources.map((s) => {
                const host = officialSourceHost(s.sourceRef)
                return (
                  <p key={`${s.courseId}-${s.sourceRef}`} className="text-xs text-[var(--text-muted)]">
                    {t(`קורס ${s.courseId} — סילבוס רשמי, שנת ${s.academicYear}: `, `Course ${s.courseId} — official syllabus, ${s.academicYear}: `)}
                    {host ? (
                      <a
                        href={s.sourceRef}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={t(`פתיחת הסילבוס הרשמי של קורס ${s.courseId} בלשונית חדשה`, `Open the official syllabus for course ${s.courseId} in a new tab`)}
                        className="rounded-sm text-[var(--purple-strong)] underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--purple)]"
                      >
                        {t('פתיחת הסילבוס הרשמי', 'Open the official syllabus')} (<span dir="ltr">{host}</span>)
                      </a>
                    ) : (
                      <span>{t('מקור רשמי שנשמר במערכת', 'Official source saved in the system')}</span>
                    )}
                  </p>
                )
              })}
              {coverage && (
                <p className="text-xs text-[var(--text-muted)]">
                  {t(`נמצאה עדות רשמית עבור ${coverage.coveredCourseCount} מתוך ${coverage.requestedCourseCount} קורסים אפשריים.`, `Official evidence found for ${coverage.coveredCourseCount} of ${coverage.requestedCourseCount} possible courses.`)}
                  {coverage.unknownCourseIds.length > 0 &&
                    (objectiveKind === 'topic'
                      ? t(` עבור חלק מהקורסים לא פורסם תוכן רשמי שניתן להשוות — היעדר אזכור בתוכן הרשמי אינו מעיד שהנושא אינו נלמד בקורס.`, ` For some courses no comparable official content was published — absence from the official content doesn't mean the topic isn't taught in the course.`)
                      : t(` עבור חלק מהקורסים אופן ההוראה אינו מצוין במקור הרשמי — היעדר מידע אינו מעיד שאין בהם מעבדה.`, ` For some courses the teaching mode isn't stated in the official source — missing information doesn't mean they have no lab.`))}
                </p>
              )}
            </div>
          )}
        </>
      )}
    </section>
  )
}
