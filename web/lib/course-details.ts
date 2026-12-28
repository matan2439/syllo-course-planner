/**
 * View model for the Next-native read-only course-details panel.
 *
 * `buildCourseDetails` normalizes a loose raw course into a stable shape,
 * tolerating both the Next repository VM (camelCase) and a `courseMap`-style
 * entry (snake_case). Feeding from the repository VM is the live path; the
 * snake_case branch is kept for raw catalog entries.
 *
 * Pure presentation mapping: no selection, eligibility, scoring or board logic.
 */
import type { PrerequisiteStatusVM, RepositoryAssessment, RepositoryGradeSummary } from './repository'
import { courseNameEn } from './course-names'

export type { PrerequisiteStatusVM }

export type CoursePrereq = { id: string; name: string | null }

export type CourseDetailsVM = {
  id: string
  name: string
  nameEn?: string | null
  weeklyHours: number | null
  credits: number | null
  category: string | null
  offered: string[]
  /** false = officially not offered this catalog year; null/absent = no official answer. */
  offeredInYear?: boolean | null
  prerequisites: CoursePrereq[]
  /** 'unknown' (default) must never render as "אין דרישות קדם" — only 'verified_none' may. */
  prerequisiteStatus?: PrerequisiteStatusVM
  /** Faithful AND/OR rendering from the official catalog, when available. */
  prerequisitesLabel?: string | null
  syllabusUrl: string | null
  assessment?: RepositoryAssessment
  gradeSummary?: RepositoryGradeSummary | null
}

type RawPrereq = {
  course_id?: string | null
  id?: string | null
  name_he?: string | null
  name?: string | null
}

export type RawCourseDetails = {
  course_id?: string | null
  id?: string | null
  name_he?: string | null
  name_en?: string | null
  nameEn?: string | null
  name?: string | null
  weekly_hours?: number | null
  weeklyHours?: number | null
  credits?: number | null
  program_category_name_he?: string | null
  category?: string | null
  offered_semesters?: string[] | null
  offered?: string[] | null
  offered_in_year?: boolean | null
  offeredInYear?: boolean | null
  prerequisite_details?: RawPrereq[] | null
  prerequisites?: Array<string | RawPrereq> | null
  prerequisiteStatus?: PrerequisiteStatusVM | null
  prerequisitesLabel?: string | null
  syllabus_url?: string | null
  syllabusUrl?: string | null
  assessment?: RepositoryAssessment
  gradeSummary?: RepositoryGradeSummary | null
}

function normalizePrereqs(raw: RawCourseDetails): CoursePrereq[] {
  // Prefer the id+name pairs; fall back to a plain id array (name unknown).
  const source: Array<string | RawPrereq> =
    raw.prerequisite_details ?? raw.prerequisites ?? []
  return source
    .map((p) =>
      typeof p === 'string'
        ? { id: p, name: null }
        : { id: p.course_id ?? p.id ?? '', name: p.name_he ?? p.name ?? null }
    )
    .filter((p) => p.id) // drop falsy ids — never a nameless, idless chip
}

export function buildCourseDetails(raw: RawCourseDetails): CourseDetailsVM {
  const id = raw.course_id ?? raw.id ?? ''
  const prerequisites = normalizePrereqs(raw)
  return {
    id,
    // Real data ships name_he: null rows — never let a null/empty name render.
    name: raw.name_he ?? raw.name ?? `קורס ${id}`,
    nameEn: raw.name_en ?? raw.nameEn ?? courseNameEn(id),
    weeklyHours: raw.weekly_hours ?? raw.weeklyHours ?? null,
    credits: raw.credits ?? null,
    category: raw.program_category_name_he ?? raw.category ?? null,
    offered: raw.offered_semesters ?? raw.offered ?? [],
    offeredInYear: typeof (raw.offeredInYear ?? raw.offered_in_year) === 'boolean'
      ? (raw.offeredInYear ?? raw.offered_in_year)
      : null,
    prerequisites,
    prerequisiteStatus:
      raw.prerequisiteStatus ?? (prerequisites.length > 0 ? 'verified' : 'unknown'),
    prerequisitesLabel: raw.prerequisitesLabel ?? null,
    syllabusUrl: raw.syllabus_url ?? raw.syllabusUrl ?? null,
    ...(raw.assessment ? { assessment: raw.assessment } : {}),
    ...(raw.gradeSummary !== undefined ? { gradeSummary: raw.gradeSummary } : {}),
  }
}
