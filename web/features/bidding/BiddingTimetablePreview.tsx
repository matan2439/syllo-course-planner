'use client'

import { useState } from 'react'
import WeeklyScheduleGrid from '../schedule/components/WeeklyScheduleGrid'
import { useLocale } from '../locale/LocaleProvider'
import { courseDisplayName } from '../../lib/course-names'
import { sourceMeetingLabel } from '../locale/schedule-labels'
import { type BiddingTimetable, timetableImport } from './timetable-import'
import type { BiddingDraft } from '../../../shared/planner/bidding'

const BUTTON = 'btn btn-secondary'
export default function BiddingTimetablePreview({ timetable, draft, onOpenTimetable, onImport, onImportPacket }: {
  timetable: BiddingTimetable | null; draft: BiddingDraft; onOpenTimetable?: () => void; onImport: () => void; onImportPacket: () => void
}) {
  const { t, locale } = useLocale()
  const [gridOpen, setGridOpen] = useState(false)
  const preview = timetable ? timetableImport(draft, timetable) : null
  const displayName = (row: BiddingTimetable['rows'][number]) => courseDisplayName({ id: row.courseId, name: row.name }, locale)
  const blocks = (timetable?.rows ?? []).flatMap(row => row.slots.map((slot, i) => ({
    key: `${row.courseId}:${row.groupId}:${i}`, courseId: row.courseId, courseName: displayName(row),
    groupId: row.groupId, kind: row.kind, slot,
  })))
  return <section className="min-w-0 space-y-3 rounded-xl border border-[var(--border)] p-3" aria-label={t('מערכת השעות לבידינג', 'Timetable for bidding')}>
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div><h3 className="font-semibold">{t('1. בחרו קבוצות במערכת השעות', '1. Choose groups in timetable')}</h3>
        {timetable && <p className="text-xs text-[var(--text-muted)]"><bdi>{timetable.term.year}–{timetable.term.year + 1}</bdi> · {t('סמסטר', 'Semester')} {timetable.term.semester === 1 ? t('א׳', '1') : t('ב׳', '2')}</p>}
      </div>
      {onOpenTimetable && <button type="button" className={BUTTON} onClick={onOpenTimetable}>{t('בחירת קבוצות במערכת', 'Choose timetable groups')}</button>}
    </div>
    {!timetable || !timetable.rows.length ? <p className="text-sm text-[var(--text-muted)]">{t('בחרו סמסטר וקבוצות במערכת השעות. הבחירות יופיעו כאן בלי להזין שוב את הקורסים.', 'Choose a semester and groups in the timetable. Your selections will appear here without re-entering courses.')}</p> : <>
      <ul className="grid gap-2 text-sm sm:grid-cols-2" aria-label={t('קבוצות שנבחרו במערכת', 'Selected timetable groups')}>
        {timetable.rows.map(row => <li className="min-w-0 rounded-lg bg-[var(--surface)] p-2" key={`${row.courseId}:${row.groupId}`}>
          <strong>{displayName(row)}</strong> · <bdi>{row.courseId}</bdi><br />
          {locale === 'en' && /[\u0590-\u05ff]/.test(row.name) && displayName(row) === `Course ${row.courseId}` &&
            <div className="text-xs text-[var(--text-muted)]">{t('שם מקורי', 'Original name')}: <bdi dir="rtl">{row.name}</bdi></div>}
          {t('קבוצה', 'Group')} <bdi>{row.group}</bdi>{row.groupId && row.groupId !== row.group && <> · {t('מס׳ מקור', 'Source ID')} <bdi>{row.groupId}</bdi></>} · {sourceMeetingLabel(row.slots, locale)}
          {row.sourceYear !== timetable.term.year && <p className="text-xs text-amber-700 dark:text-amber-300">{t('שנת המקור אינה תואמת — לא תועתק לטיוטה.', 'Source year does not match — not imported.')}</p>}
        </li>)}
      </ul>
      <div className="min-w-0 rounded-lg border border-[var(--border)] p-2">
        <button type="button" className="w-full text-start text-sm font-medium" aria-expanded={gridOpen} onClick={() => setGridOpen(v => !v)}>{gridOpen ? t('הסתרת לוח שעות שבועי', 'Hide weekly timetable') : t('הצגת לוח שעות שבועי', 'View weekly timetable')}</button>
        {gridOpen && <div className="mt-2 min-w-0"><WeeklyScheduleGrid blocks={blocks} /></div>}
      </div>
      <p className="text-xs text-[var(--text-muted)]">{t('התצוגה משקפת את הקבוצות שנבחרו במערכת השבועית, לא תוצאת רישום. שינוי קבוצות במערכת אינו מוחק בחירות או חלופות מהטיוטה.', 'This shows the weekly timetable selections, not enrollment results. Changing timetable groups does not delete draft choices or alternatives.')}</p>
      {timetable.hasClashes && <p role="status" className="text-sm text-amber-700 dark:text-amber-300">{t('במערכת יש חפיפות בין קבוצות. בדקו אותן לפני רישום.', 'The timetable contains overlapping groups. Review them before registration.')}</p>}
      <p className="text-xs text-[var(--text-muted)]">{t('נתוני קבוצות מ־bid-it (לא רשמי). יש לוודא את המועדים והקבוצות מול אתר הרישום.', 'Group data from bid-it (unofficial). Verify the times and groups on the registration site.')}</p>
      {preview && !preview.canUseTerm && <p role="status" className="text-sm text-amber-700 dark:text-amber-300">{t('הטיוטה מכילה בחירות לסמסטר אחר. בחרו את הסמסטר המתאים במערכת; הטיוטה הקיימת לא תוחלף.', 'This draft contains choices for another term. Choose its term in the timetable; the existing draft will not be replaced.')}</p>}
      <p className="text-xs text-[var(--text-muted)]">{t('יש מסלולים שבהם נרשמים למנות שנקבעו מראש, ולא לכל קורס בנפרד. בחרו לפי הוראות המסלול שלכם.', 'Some programs register predefined packets rather than individual courses. Follow your own program’s registration instructions.')}</p>
      <div className="flex flex-wrap gap-2"><button type="button" className={`${BUTTON} bg-[var(--purple-strong)] text-white`} disabled={!preview?.allowed} onClick={onImport}>
        {preview?.sameTerm ? t(`הוספת ${preview.additions.length} קבוצות חסרות לטיוטה`, `Add ${preview.additions.length} missing groups to draft`) : t('שימוש בסמסטר המוצג והוספת קבוצות', 'Use shown semester and add groups')}
      </button>
      <button type="button" className={BUTTON} disabled={!preview?.packetAllowed} onClick={onImportPacket}>{t('יצירת טיוטת מנה מהקבוצות', 'Create packet draft from groups')}</button></div>
      <p className="text-xs text-[var(--text-muted)]">{t('יצירת טיוטת מנה אינה מזהה מנה רשמית. יש להזין את מזהה המנה שפורסם ולוודא את כל הקורסים והקבוצות.', 'A packet draft does not identify an official packet. Enter its published identifier and verify all courses and groups.')}</p>
      {preview?.allowed && <p className="text-xs text-[var(--text-muted)]">{t('בחירות קיימות נשמרות. קבוצות חדשות מתחילות בניקוד המינימום (לפחות נקודה אחת). יש לאשר את הניקוד והכללים.', 'Existing choices stay unchanged. New groups start at the minimum bid (at least one point). Review points and rules.')}</p>}
    </>}
  </section>
}
