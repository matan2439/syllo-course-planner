import type { OfficialExam } from '../../../shared/planner/official-exams'
import { jerusalemDateTime } from './schedule-calendar'

const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

/** TAU publishes local start times, not durations. Resolve each instant in Israel
 * independently of the browser timezone; missing, skipped or repeated clock
 * times cannot establish an exact start-to-start interval. */
export function officialExamStartMinute(exam: Pick<OfficialExam, 'date' | 'start'>): number | null {
  if (exam.start === null) return null
  try {
    const instant = jerusalemDateTime(exam.date, exam.start)
    const millis = instant.getTime()
    // Israel's DST rollback repeats one local hour. Without a UTC offset the
    // source cannot distinguish two instants in that hour.
    const wall = clock.format(instant)
    if ([-3_600_000, 3_600_000].some(offset => clock.format(new Date(millis + offset)) === wall)) return null
    return millis / 60_000
  } catch {
    return null
  }
}

export function officialExamStartGapMinutes(first: number | null, second: number | null): number | null {
  return first === null || second === null ? null : Math.abs(second - first)
}

export function formatOfficialStartGap(minutes: number | null, locale: 'he' | 'en'): string {
  if (minutes === null) return locale === 'he' ? 'מרווח בין זמני ההתחלה אינו ידוע' : 'Start-to-start interval unknown'
  const hours = Math.floor(minutes / 60)
  const remainder = minutes % 60
  const heHours = hours === 1 ? 'שעה אחת' : `${hours} שעות`
  const enHours = `${hours} ${hours === 1 ? 'hour' : 'hours'}`
  const heMinutes = remainder === 1 ? 'דקה אחת' : `${remainder} דקות`
  const enMinutes = `${remainder} ${remainder === 1 ? 'minute' : 'minutes'}`
  const duration = locale === 'he'
    ? [hours ? heHours : null, remainder || !hours ? heMinutes : null].filter(Boolean).join(' ו־')
    : [hours ? enHours : null, remainder || !hours ? enMinutes : null].filter(Boolean).join(' ')
  return locale === 'he' ? `${duration} בין זמני ההתחלה` : `${duration} start to start`
}
