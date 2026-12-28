/** Explicit local-only source review surface. No route, loader default, network or apply action.
 * Accepts separately generated hidden Materials windows; imported only by the local harness.
 */
import { boardResponseToModel } from '../../../../shared/planner/adapters'
import { boardResponseSchema } from '../../../../shared/planner/wire'
import { describeDegreeAmountReview, readBoardDegreeAmountReview } from '../../../../shared/planner/degree_amount_review'
import { adaptRequirementsFromModel } from '../../../lib/requirements'
import { adaptRepository, offeringStatus } from '../../../lib/repository'
import type { RawBoard } from '../../../lib/board'
import ProgressBadge from './ProgressBadge'

const ID = 'materials_engineering_2027'
const LABS = new Set(['0581-3132','0581-3134'])
const CANCELED = new Set(['0581-4117','0581-4118'])

function readWindow(raw: unknown, years: readonly number[]) {
  const board = boardResponseSchema.parse(raw)
  const review = readBoardDegreeAmountReview(board.metadata, ID)
  if (!review || 'source_data_invalid' in review || !('reported_degree_semester_hours_range' in review)
      || review.scope.tcid !== '7843' || review.scope.source_year !== 2026) throw new Error('Materials 2026 scoped review required')
  const expected=years.flatMap(y=>[`year_${y}_semester_a`,`year_${y}_semester_b`])
  if (board.semesters.map(s=>s.semester_id).join(',')!==expected.join(',')) throw new Error('Materials preview window mismatch')
  const model = boardResponseToModel(board)
  if (Object.keys(model.courseCatalog).some(id=>CANCELED.has(id))) throw new Error('Canceled project in Materials review')
  const repository=adaptRepository(board as unknown as RawBoard)
  return {board, model, repository, review, requirements:adaptRequirementsFromModel(model)}
}

export default function MaterialsLocalPreview({early,late}:{early:unknown;late:unknown}) {
  const windows=[readWindow(early,[1,2]),readWindow(late,[3,4])]
  if (JSON.stringify(windows[0].review)!==JSON.stringify(windows[1].review)) throw new Error('Materials window review mismatch')
  const projects=windows[1].board.semesters.flatMap(s=>s.courses.filter(c=>['0581-4122','0581-4123'].includes(c.course_id))
    .map(c=>({course:c, semester:s.semester_id})))
  if (projects.length!==2 || new Set(projects.map(p=>p.course.course_id)).size!==2 ||
      projects.some(({course,semester})=>!course.is_mandatory || course.offered_in_year!==false ||
        semester!==(course.course_id==='0581-4122'?'year_4_semester_a':'year_4_semester_b'))) throw new Error('Unresolved current project source required')
  const lateLabs=windows[1].repository.categories.find(c=>c.id==='advanced_lab_choice')
  const choice=(windows[1].board.metadata.program_requirements_categories as {categories?:Array<{category_id:string;min_courses:number;max_courses?:number}>})?.categories?.find(c=>c.category_id==='advanced_lab_choice')
  if (!choice || choice.min_courses!==1 || choice.max_courses!==1 || !lateLabs ||
      lateLabs.courses.length!==2 || new Set(lateLabs.courses.map(c=>c.id)).size!==2 ||
      lateLabs.courses.some(c=>!LABS.has(c.id) || offeringStatus(c)!=='offered'
        || c.allowedSemesterIds?.join(',')!=='year_4_semester_a')) throw new Error('Material lab choice source mismatch')
  return <article aria-label="תצוגת סקירה מבודדת של הנדסת חומרים">
    <h2>הנדסת חומרים – תצוגת סקירה בלבד</h2>
    <p>{describeDegreeAmountReview(windows[0].review)}</p>
    {windows.map(({board,model,repository,requirements},index)=><section key={index} aria-label={index===0?'שנים א׳–ב׳':'שנים ג׳–ד׳'}>
      <h3>{index===0?'שנים א׳–ב׳':'שנים ג׳–ד׳'}</h3>
      <ProgressBadge requirements={requirements} />
      <p>קורסי חובה מוצגים: {model.semesters.flatMap(s=>s.courses).filter(c=>c.isMandatory).length}</p>
      {board.semesters.map(s=><section key={s.semester_id} aria-label={s.semester_id}>
        <h4>{s.display_name??s.semester_id}</h4>
        <ul>{s.courses.map(c=><li key={c.course_id}>{c.course_id} – {model.courseCatalog[c.course_id]?.nameHe??c.name_he}
          {c.is_mandatory && c.offered_in_year===false && <strong> – קורס חובה, אין היצע מאומת השנה; לא ניתן לשבץ</strong>}
          {typeof c.weekly_hours==='number' && <span> – {c.weekly_hours} ש״ס</span>}
          {typeof c.credits==='number' && <span> / {c.credits} נ״ז משוקללות</span>}
        </li>)}</ul>
      </section>)}
      <p>קורסים ייחודיים במאגר חלון זה: {repository.totalCourses}</p>
      {repository.categories.filter(c=>c.id==='advanced_lab_choice').map(c=><section key={c.id} aria-label="בחירת מעבדה מתקדמת">
        <h4>יש לבחור מעבדה אחת בלבד, שנה ד׳ סמסטר א׳</h4>
        <ul>{c.courses.filter(course=>LABS.has(course.id)).map(course=><li key={course.id}>{course.id} – {course.name} – {offeringStatus(course)==='offered'?'היצע מאומת':'היצע טעון בירור'}; {course.allowedSemesterIds?.join(', ')}</li>)}</ul>
      </section>)}
    </section>)}
  </article>
}
