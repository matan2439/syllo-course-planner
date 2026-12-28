/**
 * View-model adapter for metadata.program_requirements_validation from the
 * board JSON — the same pre-computed block the canonical planner renders.
 * Strictly a pass-through of shipped numbers and Hebrew labels: no
 * requirement recalculation, no inference, no mutation.
 */
import type { RawBoard } from './board'
import type { BoardModel } from '../../shared/planner/model'
import { readBoardDegreeAmountReview, type DegreeAmountReview } from '../../shared/planner/degree_amount_review'

type RawCategoryResult = {
  category_id: string
  name_he: string
  min_courses: number
  is_core?: boolean
  selected_count: number
  satisfied: boolean
  missing_count: number
  selected_courses?: string[]
}

type RawRequirementsValidation = {
  valid: boolean
  total_required_hours: number
  planned_hours: number
  remaining_hours: number
  core_courses_total_min: number
  core_courses_selected: number
  core_courses_satisfied: boolean
  category_results?: RawCategoryResult[]
  warnings?: string[]
  explanation?: string
}

export type RequirementCategoryVM = {
  id: string
  title: string
  minCourses: number
  /** Core categories feed the core-courses total; absent on older snapshots. */
  isCore?: boolean
  selectedCount: number
  satisfied: boolean
  missingCount: number
  /** Course ids the server counted toward this category. */
  selectedCourseIds: string[]
}

export type RequirementsVM = {
  valid: boolean
  degreeAmountReview?: DegreeAmountReview
  plannedHours: number
  totalRequiredHours: number
  remainingHours: number
  core: { selected: number; min: number; satisfied: boolean }
  categories: RequirementCategoryVM[]
  warnings: string[]
  explanation: string | null
}

export function adaptRequirements(raw: RawBoard): RequirementsVM | null {
  const v = raw.metadata?.program_requirements_validation as
    | RawRequirementsValidation
    | undefined
  if (!v || typeof v.total_required_hours !== 'number') return null

  const review = readBoardDegreeAmountReview(raw.metadata)
  return {
    valid: v.valid && !review,
    ...(review ? { degreeAmountReview: review } : {}),
    plannedHours: v.planned_hours,
    totalRequiredHours: v.total_required_hours,
    remainingHours: v.remaining_hours,
    core: {
      selected: v.core_courses_selected,
      min: v.core_courses_total_min,
      satisfied: v.core_courses_satisfied,
    },
    categories: (v.category_results ?? []).map((c) => ({
      id: c.category_id,
      title: c.name_he,
      minCourses: c.min_courses,
      ...(c.is_core != null ? { isCore: c.is_core } : {}),
      selectedCount: c.selected_count,
      satisfied: c.satisfied,
      missingCount: c.missing_count,
      selectedCourseIds: c.selected_courses ?? [],
    })),
    warnings: v.warnings ?? [],
    explanation: v.explanation ?? null,
  }
}

/**
 * Same RequirementsVM shape as adaptRequirements, sourced from the canonical
 * BoardModel (used by /planner/native) instead of the raw board JSON (used
 * by /plan). Both paths pass through shipped numbers only — never recomputed.
 */
export function adaptRequirementsFromModel(model: BoardModel): RequirementsVM | null {
  const v = model.requirementsValidation
  if (!v) return null
  return {
    valid: v.valid && !v.degreeAmountReview,
    ...(v.degreeAmountReview ? { degreeAmountReview: v.degreeAmountReview } : {}),
    plannedHours: v.plannedHours,
    totalRequiredHours: v.totalRequiredHours,
    remainingHours: v.remainingHours,
    core: { selected: v.coreCoursesSelected, min: v.coreCoursesTotalMin, satisfied: v.coreCoursesSatisfied },
    categories: v.categories.map((c) => ({
      id: c.categoryId, title: c.nameHe, minCourses: c.minCourses,
      ...(c.isCore != null ? { isCore: c.isCore } : {}),
      selectedCount: c.selectedCount, satisfied: c.satisfied, missingCount: c.missingCount,
      selectedCourseIds: c.selectedCourseIds ?? [],
    })),
    warnings: v.warnings,
    explanation: null,
  }
}
