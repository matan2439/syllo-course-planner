'use client'

import { semesterTitleHe } from '../../../lib/planner/board-vm'
import type { RepositoryPrerequisite } from '../../../lib/repository'
import type { MissingPrerequisites } from '../lib/prerequisite-warning'
import { useLocale } from '../../locale/LocaleProvider'
import { semesterLabel } from '../../locale/semester-label'

const label = (p: RepositoryPrerequisite) => (p.name ? `${p.name} (${p.id})` : p.id)

/**
 * A verified-prerequisite warning before a manual add commits. It is a
 * warning, not a block: "add anyway" always continues (the prerequisite may
 * be completed off-board or planned earlier elsewhere). Rendered in flow
 * above the board, so it never covers buttons and wraps on small screens.
 */
export default function PrerequisiteWarningPrompt({ warning, courseName, saving, onConfirm, onCancel }: {
  warning: MissingPrerequisites
  courseName: string
  saving: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  const { t, locale } = useLocale()
  const semester = semesterLabel(warning.semesterId, semesterTitleHe(warning.semesterId), locale)
  const singleWay = warning.ways.length === 1
  return (
    <section
      role="alertdialog"
      aria-label={t(`אזהרת דרישות קדם להוספת ${courseName}`, `Prerequisite warning for adding ${courseName}`)}
      className="flex min-w-0 flex-col gap-3 rounded-xl border border-amber-400/60 bg-amber-50 p-4 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
    >
      <div className="min-w-0">
        <h2 className="break-words text-sm font-bold">
          {t(
            `שימו לב: ל${courseName} יש דרישות קדם מאומתות שטרם מולאו לפני ${semester}`,
            `Heads up: ${courseName} has verified prerequisites not yet met before ${semester}`,
          )}
        </h2>
        {singleWay ? (
          <ul className="mt-2 list-inside list-disc space-y-1 text-sm">
            {warning.ways[0].map((p) => <li key={p.id} className="break-words">{label(p)}</li>)}
          </ul>
        ) : (
          <>
            <p className="mt-2 text-sm">{t('אפשר למלא את הדרישה באחת מהדרכים הבאות:', 'The requirement can be met in one of these ways:')}</p>
            <ul className="mt-1 list-inside list-disc space-y-1 text-sm">
              {warning.ways.map((way) => (
                <li key={way.map((p) => p.id).join(',')} className="break-words">
                  {way.map(label).join(t(' וגם ', ' and '))}
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="mt-2 text-sm">
          {t(
            'אפשר להוסיף בכל זאת — למשל אם דרישת הקדם כבר הושלמה מחוץ ללוח או תילמד קודם לכן.',
            'You can add it anyway — for example if the prerequisite was already completed off-board or will be taken earlier.',
          )}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={onConfirm}
          disabled={saving}
          className="rounded-full border border-amber-600/60 px-4 py-2 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--purple)] disabled:opacity-50"
        >
          {t('הוסף בכל זאת', 'Add anyway')}
        </button>
        <button
          type="button"
          aria-label={t('ביטול הוספת קורס', 'Cancel adding course')}
          onClick={onCancel}
          disabled={saving}
          className="rounded-full border border-[var(--border)] px-4 py-2 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--purple)] disabled:opacity-50"
        >
          {t('ביטול', 'Cancel')}
        </button>
      </div>
    </section>
  )
}
