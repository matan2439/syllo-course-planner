/**
 * View-model adapter for metadata.program_repository_courses from the board
 * JSON contract (same file the canonical planner consumes). Pure presentation
 * mapping — no selection, eligibility, or requirement logic.
 */
import type { RawBoard } from './board'
import { courseNameEn } from './course-names'

type RawRepoCourse = {
  course_id: string
  name_he: string | null
  name_en?: string | null
  weekly_hours: number | null
  category_id: string | null
  program_category_name_he: string | null
  offered_semesters: string[] | null
  /** Official registry answer for the catalog year; null/absent = unknown, never assume offered. */
  offered_in_year?: boolean | null
  difficulty_level: string | null
  syllabus_url: string | null
  is_mandatory?: boolean
  is_placeholder?: boolean
  credits?: number | null
  prerequisite_details?: Array<{ course_id?: string | null; name_he?: string | null }> | null
  prerequisites?: Array<string | { course_id?: string | null; id?: string | null; name_he?: string | null; name?: string | null }> | null
  effective_allowed_semesters?: string[] | null
  assessment_type?: string | null
  assessment_text_raw?: string | null
  syllabus_assessment_he?: string | null
  syllabus_source_url?: string | null
  grade_signal?: {
    average_grade?: number | null
    num_students_total?: number | null
    years_available?: number[] | null
    source_name?: string | null
    source_url?: string | null
  } | null
}

export type AssessmentKind = 'exam' | 'take_home' | 'project' | 'assignment' | 'lab' | 'mixed' | 'no_exam' | 'unknown'
export type RepositoryAssessment = { kind: AssessmentKind; text: string | null; sourceUrl: string | null }
export type RepositoryGradeSummary = {
  mean: number
  students: number | null
  /** A board-only signal may list years without individual semester counts. */
  terms: number | null
  years?: number[]
  sources: Array<{ label: string; url: string | null; snapshotAt?: string | null }>
}

export type RepositoryPrerequisite = { id: string; name: string | null; nameEn?: string | null }
/**
 * What the official prerequisite catalog (data/prerequisites/tau.json) proves:
 * 'verified' — prerequisites are listed; 'verified_none' — the registrar holds
 * none; 'unknown' — no verified answer, which must never render as "אין דרישות קדם".
 */
export type PrerequisiteStatusVM = 'verified' | 'verified_none' | 'unknown'
/**
 * The verified prerequisite expression with its AND/OR structure intact, so
 * eligibility checks never flatten "א או ב" into "א וגם ב".
 */
export type PrerequisiteExpressionVM =
  | { course: RepositoryPrerequisite }
  | { all: PrerequisiteExpressionVM[] }
  | { any: PrerequisiteExpressionVM[] }
export type RepositoryPrerequisiteDetails = {
  status: PrerequisiteStatusVM
  prerequisites: RepositoryPrerequisite[]
  /** Faithful Hebrew rendering of the AND/OR expression, e.g. "א וגם (ב או ג)". */
  label: string | null
  /** The same expression as a tree; null unless status is 'verified'. */
  expression: PrerequisiteExpressionVM | null
}

export type RepoCourseVM = {
  id: string
  name: string
  nameEn?: string | null
  weeklyHours: number | null
  credits?: number | null
  prerequisites?: RepositoryPrerequisite[]
  prerequisiteStatus?: PrerequisiteStatusVM
  prerequisitesLabel?: string | null
  prerequisiteExpression?: PrerequisiteExpressionVM | null
  offered: string[]
  /** false = officially not offered this catalog year; null/absent = no official answer. */
  offeredInYear?: boolean | null
  difficulty: string | null
  syllabusUrl: string | null
  allowedSemesterIds?: string[]
  /** A reserved slot not yet chosen (שער רוח placeholder), not an official course. */
  isPlaceholder?: boolean
  assessment?: RepositoryAssessment
  gradeSummary?: RepositoryGradeSummary | null
}

/**
 * Why a course has no placeable semester, as far as official data proves:
 * 'offered' — semester data exists; 'not_offered_this_year' — the official
 * registry says the course is not offered in the catalog year
 * (offered_in_year === false, e.g. 0542-4226 in 2026); 'unknown' — no
 * official offering data, which must never render as "not offered".
 * Semesters are never invented to fill the gap.
 */
export type OfferingStatus = 'offered' | 'not_offered_this_year' | 'unknown'

export function offeringStatus(course: {
  offered: readonly string[]
  offeredInYear?: boolean | null
}): OfferingStatus {
  if (course.offered.length > 0) return 'offered'
  return course.offeredInYear === false ? 'not_offered_this_year' : 'unknown'
}

export type RepoCategoryVM = {
  id: string
  title: string
  membershipViewOnly?: boolean
  courses: RepoCourseVM[]
}

export type RepositoryVM = {
  categories: RepoCategoryVM[]
  totalCourses: number
}

function assessmentOf(course: RawRepoCourse): RepositoryAssessment {
  const text = course.assessment_text_raw?.trim() || course.syllabus_assessment_he?.trim() || null
  const explicit = course.assessment_type as AssessmentKind
  const known: AssessmentKind[] = ['exam', 'take_home', 'project', 'assignment', 'lab', 'mixed', 'no_exam']
  let kind: AssessmentKind = known.includes(explicit) ? explicit : 'unknown'
  if (kind === 'unknown' && text) {
    // The official heading identifies the final assessment. Remove the standard
    // "additional assignments may be required" footer before recognizing types.
    const finalText = text.replace(/ייתכנו מטלות נוספות[^|]*|Students may be required to submit additional assignments[^|]*/gi, '')
    const noExam = /(?:ללא|אין)\s+(?:בחינה|מבחן)|no\s+(?:final\s+)?exam/i.test(finalText)
    const examText = finalText.replace(/(?:ללא|אין)\s+(?:בחינה|מבחן)|no\s+(?:final\s+)?exam/gi, '')
    const takeHome = /בחינת?\s+בית|take[ -]?home/i.test(examText)
    const exam = !takeHome && /בחינ[הת]|מבחן|\bexam\b/i.test(examText)
    const project = /פרו?י+קט|\bproject\b/i.test(finalText)
    const lab = /דו[״"']?ח\s+מעבדה|דוח מעבדה|lab(?:oratory)?\s+report/i.test(finalText)
    const assignment = /עבוד[הת]\s+(?:בית|סיכום|מסכמת)|מטלה מסכמת|final\s+(?:paper|assignment)|homework/i.test(finalText)
    const kinds: AssessmentKind[] = [takeHome && 'take_home', exam && 'exam', project && 'project', lab && 'lab', assignment && 'assignment'].filter(Boolean) as AssessmentKind[]
    kind = kinds.length > 1 ? 'mixed' : kinds[0] ?? (noExam ? 'no_exam' : 'unknown')
  }
  return { kind, text, sourceUrl: course.syllabus_source_url ?? course.syllabus_url ?? null }
}

function boardGradeOf(course: RawRepoCourse): RepositoryGradeSummary | null {
  const signal = course.grade_signal
  const mean = signal?.average_grade
  if (typeof mean !== 'number' || !Number.isFinite(mean) || mean < 0 || mean > 100) return null
  const students = signal?.num_students_total
  return {
    mean,
    students: typeof students === 'number' && Number.isInteger(students) && students > 0 ? students : null,
    terms: null,
    years: (signal?.years_available ?? []).filter((year) => Number.isInteger(year)),
    sources: signal?.source_name ? [{ label: signal.source_name, url: signal.source_url ?? null }] : [],
  }
}

type PrerequisiteExpression =
  | { course: string }
  | { all: PrerequisiteExpression[] }
  | { any: PrerequisiteExpression[] }

type RawPrerequisiteRecord = {
  status?: string | null
  expression?: PrerequisiteExpression | null
  course_names?: Record<string, string> | null
}

function flattenExpression(expr: PrerequisiteExpression | null | undefined, names: Record<string, string>, out: RepositoryPrerequisite[], seen: Set<string>) {
  if (!expr) return
  if ('course' in expr) {
    if (expr.course && !seen.has(expr.course)) {
      seen.add(expr.course)
      out.push({ id: expr.course, name: names[expr.course] ?? null, nameEn: courseNameEn(expr.course) })
    }
    return
  }
  for (const child of 'all' in expr ? expr.all : expr.any) flattenExpression(child, names, out, seen)
}

function expressionVM(expr: PrerequisiteExpression, names: Record<string, string>): PrerequisiteExpressionVM {
  if ('course' in expr) return { course: { id: expr.course, name: names[expr.course] ?? null, nameEn: courseNameEn(expr.course) } }
  const op = 'all' in expr ? 'all' : 'any'
  const children = (op === 'all' ? (expr as { all: PrerequisiteExpression[] }).all : (expr as { any: PrerequisiteExpression[] }).any)
    .map((child) => expressionVM(child, names))
  return op === 'all' ? { all: children } : { any: children }
}

function expressionLabel(expr: PrerequisiteExpression, names: Record<string, string>, parentOp?: 'all' | 'any'): string {
  if ('course' in expr) return names[expr.course] ?? expr.course
  const op = 'all' in expr ? 'all' : 'any'
  const joined = ('all' in expr ? expr.all : expr.any)
    .map((child) => expressionLabel(child, names, op))
    .join(op === 'all' ? ' וגם ' : ' או ')
  return parentOp && parentOp !== op ? `(${joined})` : joined
}

/**
 * Pure mapping of the committed official prerequisite catalog
 * (data/prerequisites/tau.json `courses`) to per-course display details.
 * Only 'verified' / 'verified_none' are official answers; every other status
 * (none_listed, not_in_catalog, missing) stays 'unknown'.
 */
export function prerequisiteDetailsFromCatalog(
  courses: Readonly<Record<string, RawPrerequisiteRecord>> | null | undefined,
): Record<string, RepositoryPrerequisiteDetails> {
  const details: Record<string, RepositoryPrerequisiteDetails> = {}
  for (const [courseId, record] of Object.entries(courses ?? {})) {
    const names = record?.course_names ?? {}
    const prerequisites: RepositoryPrerequisite[] = []
    flattenExpression(record?.expression, names, prerequisites, new Set())
    if (record?.status === 'verified' && prerequisites.length > 0 && record.expression) {
      details[courseId] = {
        status: 'verified', prerequisites,
        label: expressionLabel(record.expression, names),
        expression: expressionVM(record.expression, names),
      }
    } else if (record?.status === 'verified_none') {
      details[courseId] = { status: 'verified_none', prerequisites: [], label: null, expression: null }
    } else {
      details[courseId] = { status: 'unknown', prerequisites: [], label: null, expression: null }
    }
  }
  return details
}

function rawPrerequisiteDetails(course: RawRepoCourse): RepositoryPrerequisiteDetails {
  // A שער רוח placeholder is a virtual slot, not an official course: no prerequisites by construction.
  if (course.is_placeholder) return { status: 'verified_none', prerequisites: [], label: null, expression: null }
  const source = course.prerequisite_details ?? course.prerequisites ?? []
  const prerequisites = source
    .map((p) => typeof p === 'string'
      ? { id: p, name: null }
      : { id: p.course_id ?? ('id' in p ? p.id : null) ?? '', name: p.name_he ?? ('name' in p ? p.name : null) ?? null })
    .filter((p) => p.id)
  // An empty board list proves nothing (placed courses ship [] even with real
  // prerequisites), so only a non-empty list is a verified answer here.
  // A flat board list is an AND of its entries (no OR structure is shipped).
  return prerequisites.length
    ? { status: 'verified', prerequisites, label: null, expression: { all: prerequisites.map((course) => ({ course })) } }
    : { status: 'unknown', prerequisites: [], label: null, expression: null }
}

export function adaptRepository(
  raw: RawBoard,
  gradeSummaries: Readonly<Record<string, RepositoryGradeSummary | null>> = {},
  prerequisiteDetails: Readonly<Record<string, RepositoryPrerequisiteDetails>> = {},
): RepositoryVM {
  const courses = (raw.metadata?.program_repository_courses ??
    []) as RawRepoCourse[]

  const categories: RepoCategoryVM[] = []
  const byId = new Map<string, RepoCategoryVM>()

  // A course can belong to several categories/tracks (EE: 25 courses sit in
  // more than one track). The board's declared membership
  // (program_requirements_categories[].course_ids) is the source of truth;
  // the per-course category_id is only its primary category, so grouping by
  // it alone undercounts every non-primary track (ml_ai showed 4 of 10,
  // vlsi 3 of 7). Courses in no declared category keep their primary one.
  const declared = ((raw.metadata?.program_requirements_categories as
    { categories?: Array<{ category_id?: string; name_he?: string; course_ids?: string[]; membership_view_only?: boolean }> } | undefined)
    ?.categories ?? []).filter((c) => c?.category_id)
  const memberships = new Map<string, Array<{ id: string; title: string; membershipViewOnly?: boolean }>>()
  for (const category of declared) {
    for (const courseId of category.course_ids ?? []) {
      const list = memberships.get(courseId) ?? []
      if (!list.some((entry) => entry.id === category.category_id)) {
        list.push({ id: category.category_id as string, title: category.name_he ?? 'קורסים נוספים', ...(category.membership_view_only ? { membershipViewOnly: true } : {}) })
      }
      memberships.set(courseId, list)
    }
  }

  for (const c of courses) {
    const targets = memberships.get(c.course_id) ?? [{
      id: c.category_id ?? 'uncategorized',
      title: c.program_category_name_he ?? 'קורסים נוספים',
    }]
    const prereq = prerequisiteDetails[c.course_id] ?? rawPrerequisiteDetails(c)
    const course: RepoCourseVM = {
      id: c.course_id,
      // Real data has rows with name_he: null — never let null reach the UI
      name: c.name_he ?? `קורס ${c.course_id}`,
      nameEn: c.name_en ?? courseNameEn(c.course_id),
      weeklyHours: c.weekly_hours,
      credits: typeof c.credits === 'number' && Number.isFinite(c.credits) ? c.credits : null,
      prerequisites: prereq.prerequisites,
      prerequisiteStatus: prereq.status,
      prerequisitesLabel: prereq.label,
      prerequisiteExpression: prereq.expression,
      offered: c.offered_semesters ?? [],
      offeredInYear: typeof c.offered_in_year === 'boolean' ? c.offered_in_year : null,
      difficulty: c.difficulty_level,
      syllabusUrl: c.syllabus_url,
      ...(Array.isArray(c.effective_allowed_semesters) ? { allowedSemesterIds: c.effective_allowed_semesters } : {}),
      ...(c.is_placeholder ? { isPlaceholder: true } : {}),
      assessment: assessmentOf(c),
      gradeSummary: gradeSummaries[c.course_id] ?? boardGradeOf(c),
    }
    for (const target of targets) {
      let cat = byId.get(target.id)
      if (!cat) {
        cat = { id: target.id, title: target.title, courses: [],
          ...('membershipViewOnly' in target && target.membershipViewOnly ? { membershipViewOnly: true } : {}) }
        byId.set(target.id, cat)
        categories.push(cat) // first-appearance order, as shipped by the data
      }
      cat.courses.push(course)
    }
  }

  return { categories, totalCourses: courses.length }
}
