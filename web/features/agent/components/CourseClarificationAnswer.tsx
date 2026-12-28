'use client'

import { useLocale } from '../../locale/LocaleProvider'

import { useMemo, useState } from 'react'
import { rankCourseMatches } from '../../../../shared/search/course-name-match'

export type CourseQuestionId = 'completed_courses' | 'current_courses' | 'excluded_courses'

const ANSWER_LABELS = {
  completed_courses: { prefix: 'הקורסים שהשלמתי', none: 'לא השלמתי קורסים', noneEn: "I haven't completed any courses" },
  current_courses: { prefix: 'הקורסים שאני לומד/ת כעת', none: 'איני לומד/ת קורסים כעת', noneEn: "I'm not taking any courses now" },
  excluded_courses: { prefix: 'הקורסים שברצוני להחריג', none: 'אין קורסים להחרגה', noneEn: 'No courses to exclude' },
} satisfies Record<CourseQuestionId, { prefix: string; none: string; noneEn: string }>

export function isCourseQuestion(id: string | undefined): id is CourseQuestionId {
  return id === 'completed_courses' || id === 'current_courses' || id === 'excluded_courses'
}

/** A draft answer inside a server-issued question; selection alone sends nothing. */
const MAX_SELECTED = 64

export default function CourseClarificationAnswer({ questionId, courseNameById = {}, scopes = [], disabled, onConfirm }: {
  questionId: CourseQuestionId
  courseNameById?: Readonly<Record<string, string | null | undefined>>
  /** Ready-made groups (e.g. the courses on the board) the student can pick in one click. */
  scopes?: ReadonlyArray<{ id: string; label: string; courseIds: readonly string[] }>
  disabled: boolean
  onConfirm: (ids: string[], text: string) => void
}) {
  const { t, locale } = useLocale()
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const courses = useMemo(() => Object.entries(courseNameById)
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].trim().length > 0)
    .map(([id, name]) => ({ id, name })), [courseNameById])
  const matches = useMemo(() => rankCourseMatches(query, courses, (course) => course.name, (course) => course.id), [query, courses])
  const labels = ANSWER_LABELS[questionId]
  const nameOf = (id: string) => courseNameById[id] ?? id
  const addAll = (ids: readonly string[]) => setSelected((old) => [...new Set([...old, ...ids])].slice(0, MAX_SELECTED))

  return (
    <fieldset disabled={disabled} className="mt-3 min-w-0 space-y-3 disabled:opacity-60">
      <label className="flex flex-col gap-1 text-xs text-[var(--text-muted)]">
        {t('חיפוש קורסים לתשובה', 'Search courses for your answer')}
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)}
          placeholder={t('שם קורס או מספר…', 'Course name or number…')}
          className="min-h-11 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 text-sm text-[var(--text)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--purple)]" />
      </label>
      {(scopes.length > 0 || (query.trim() && matches.length > 1)) && (
        <div role="group" aria-label={t('בחירה מהירה', 'Quick select')} className="flex flex-wrap gap-2">
          {scopes.map((scope) => (
            <button key={scope.id} type="button" onClick={() => addAll(scope.courseIds)}
              className="min-h-9 rounded-full border border-[var(--purple)]/50 px-3 py-1.5 text-xs hover:bg-[var(--purple)]/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--purple)]">
              {t(`כל ${scope.label} (${scope.courseIds.length})`, `All ${scope.label} (${scope.courseIds.length})`)}
            </button>
          ))}
          {query.trim() && matches.length > 1 && (
            <button type="button" onClick={() => addAll(matches.map(({ item }) => item.id))}
              className="min-h-9 rounded-full border border-[var(--purple)]/50 px-3 py-1.5 text-xs hover:bg-[var(--purple)]/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--purple)]">
              {t(`כל ${matches.length} התוצאות`, `All ${matches.length} results`)}
            </button>
          )}
        </div>
      )}
      {matches.length > 0 ? (
        <ul aria-label={t('קורסים לבחירה', 'Courses to choose from')} className="max-h-44 overflow-y-auto overscroll-contain divide-y divide-[var(--border)]">
          {matches.slice(0, 8).map(({ item }) => (
            <li key={item.id}>
              <label className="flex min-h-11 cursor-pointer items-center gap-3 py-2 text-sm">
                <input type="checkbox" checked={selected.includes(item.id)}
                  disabled={selected.length >= MAX_SELECTED && !selected.includes(item.id)}
                  onChange={(event) => setSelected((ids) => event.target.checked ? [...ids, item.id] : ids.filter((id) => id !== item.id))}
                  className="h-4 w-4 shrink-0 accent-[var(--purple-strong)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--purple)]" />
                <span className="min-w-0"><span className="block break-words">{item.name}</span>
                  <bdi className="text-xs text-[var(--text-muted)]">{item.id}</bdi>
                </span>
              </label>
            </li>
          ))}
        </ul>
      ) : (
        <p role="status" className="text-sm text-[var(--text-muted)]">{t('לא נמצאו קורסים. אפשר לשנות את החיפוש או להסביר לעוזר בהודעה.', 'No courses found. Change the search or explain to the assistant in a message.')}</p>
      )}
      {matches.length > 8 && <p className="text-xs text-[var(--text-muted)]">{t(`מוצגים 8 מתוך ${matches.length} קורסים. חיפוש לפי שם יצמצם את הרשימה.`, `Showing 8 of ${matches.length} courses. Searching by name will narrow the list.`)}</p>}
      {selected.length > 0 && (
        <div role="group" aria-label={t('קורסים שנבחרו לתשובה', 'Courses selected for your answer')} className="flex flex-wrap gap-2">
          {selected.map((id) => (
            <button key={id} type="button" aria-label={t(`הסר ${nameOf(id)} מהתשובה`, `Remove ${nameOf(id)} from answer`)}
              onClick={() => setSelected((ids) => ids.filter((current) => current !== id))}
              className="min-h-11 max-w-full rounded-lg border border-[var(--purple)] px-3 py-2 text-start text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--purple)]">
              {nameOf(id)} <span aria-hidden="true">×</span>
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={selected.length === 0}
          onClick={() => onConfirm(selected, `${labels.prefix}: ${selected.map(nameOf).join(', ')}`)}
          className="min-h-11 rounded-full bg-[var(--purple-strong)] px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--purple)]">
          {selected.length === 1 ? t('אישור קורס אחד', 'Confirm 1 course') : t(`אישור ${selected.length} קורסים`, `Confirm ${selected.length} courses`)}
        </button>
        <button type="button" disabled={selected.length > 0} onClick={() => onConfirm([], labels.none)}
          className="min-h-11 rounded-full border border-[var(--border)] px-4 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--purple)]">
          {locale === 'en' ? labels.noneEn : labels.none}
        </button>
      </div>
    </fieldset>
  )
}
