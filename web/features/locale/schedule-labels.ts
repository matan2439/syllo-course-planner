import type { Locale } from './LocaleProvider'
import type { TimeSlot } from '../../../shared/planner/schedule'

const DAYS: Record<string, string> = { א: 'Sunday', ב: 'Monday', ג: 'Tuesday', ד: 'Wednesday', ה: 'Thursday', ו: 'Friday' }
const TEACHING: Record<string, string> = {
  'ראשית': 'Primary', 'משנית': 'Secondary', 'שיעור': 'Lecture', 'תרגיל': 'Tutorial',
  'שיעור ותרגיל': 'Lecture and tutorial', 'מעבדה': 'Lab', 'סמינר': 'Seminar', 'סדנה': 'Workshop', 'פרויקט': 'Project',
}

export const weekDayLabel = (day: string, locale: Locale) => locale === 'en' ? DAYS[day] ?? day : day
export const teachingLabel = (mode: string, locale: Locale) => locale === 'en' ? TEACHING[mode] ?? mode : mode

/** Presentation only: retain source placeholders in the underlying selection and export. */
export function sourceMeetingLabel(slots: readonly TimeSlot[], locale: Locale): string {
  const unknown = locale === 'en' ? 'No meeting time in source' : 'אין שעת מפגש במקור'
  const absent = (value: string) => !value.trim() || /^-+$/.test(value.trim())
  return slots.map(slot => absent(slot.day) || absent(slot.start) || absent(slot.end)
    ? unknown : `${weekDayLabel(slot.day, locale)} ${slot.start}–${slot.end}`).join(', ') || unknown
}
