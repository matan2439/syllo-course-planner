/** Detached review harness only. Not mounted in NativePlannerJourney or any
 * route. Never turns window completeness into degree approval. */
import { isBmeDegreePreview, BME_TRACK_PROGRAM_ID as PROGRAM, type BmeTrackChoiceSnapshot } from '../../../../shared/planner/bme-track-choice'
import { windowBoardId } from '../../../../shared/planner/window_board'
import { adaptRequirements } from '../../../lib/requirements'
import type { RawBoard } from '../../../lib/board'
import type { DegreeRule } from '../../../../shared/planner/degree-rules'
import DegreeRulesPanel from './DegreeRulesPanel'

export default function BmeDetachedReviewPanel({ id, board, semesters, choice }: {
  id: string
  board: RawBoard
  semesters: readonly { semesterId: string; courseIds: readonly string[] }[]
  choice?: BmeTrackChoiceSnapshot | null
}) {
  const early = id === windowBoardId(PROGRAM, 1)
  if (!isBmeDegreePreview(id) || (!early && id !== PROGRAM)) return null
  const rules = (board.metadata?.degree_rules ?? []) as DegreeRule[]
  const requirements = adaptRequirements(board)
  return <section dir="rtl" aria-label="בדיקת לוח הנדסה ביו-רפואית">
    <p role="status">תצוגת בדיקה בלבד — אין אישור לתואר או לרישום. החלת תוכנית חסומה.</p>
    <p>{early ? 'שנים א׳–ב׳' : 'שנים ג׳–ד׳'}: {requirements?.plannedHours ?? 'לא ידוע'} ש״ס חובות בחלון בלבד.</p>
    <p>ידיעון 2026/27, לכל התואר: 190 ש״ס, מתוכן 144 ש״ס קורסי חובה (137.5 נ״ז משוקללות). אין אישור להשלמת התואר.</p>
    {early && <p>מעבדת הנדסה יצירתית עשויה להתאים לחלון זה בכפוף לתנאי הקדם ואישור ספירת קורס יחיד לכל התואר. בחירה והחלה עדיין חסומות.</p>}
    <p>שער רוח: 6 ש״ס, התאמה אישית מצריכה בדיקה.</p>
    <DegreeRulesPanel rules={rules} requirements={early ? null : requirements}
      semesters={semesters} selectedDegreeTrackIds={choice?.data?.track_ids}/>
  </section>
}
