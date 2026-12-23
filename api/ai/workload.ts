/**
 * Displayed semester workload — ONE basis for every surface that shows a
 * proposal's load (peak ש״ש, total, per-semester hours and the cap verdicts
 * derived from them).
 *
 * Benchmark gap (23.12.2026): the numbers were computed plan-only, so a
 * semester the student had already loaded (committed courses the plan does
 * not touch, or courses with no catalog profile) showed only the newly
 * added hours — "פסגת עומס 14" next to a real 27+ ש״ש semester — and a
 * course without known hours silently contributed 0.
 *
 * The basis here is the AUGMENTED board: the plan's semesters merged with
 * the existing placements that survive the proposal (`existingBySemester`,
 * see `existingLoadBasis`). A course whose weekly hours are unknown
 * contributes nothing to the known sum but marks the load `partial`, so the
 * UI can say so instead of presenting an undercount as exact.
 */

export interface WorkloadSemester {
  semesterId: string;
  courseIds: readonly string[];
}

export interface SemesterLoad {
  semesterId: string;
  /** Known weekly hours. An undercount when `partial` is true. */
  hours: number;
  /** True when a course in this semester has no known weekly hours. */
  partial: boolean;
  unknownCourseIds: string[];
}

export interface Workload {
  peakHours: number;
  totalHours: number;
  activePeriods: number;
  /** True when any counted course has no known weekly hours. */
  partial: boolean;
  unknownCourseIds: string[];
}

/** Weekly hours for a course, or null/undefined when they are not known. */
export type HoursOf = (courseId: string) => number | null | undefined;

/**
 * Which committed placements still load their semester after a proposal:
 *  - a completed course never loads a semester (it is not taken there, and
 *    its hours already sit in prior progress);
 *  - in a semester the plan covers, a managed course (one with a catalog
 *    profile) that the plan omits was removed/moved by the proposal, so it
 *    must not load its old semester — but an unmanaged course (no profile)
 *    is preserved on the board exactly where it is, so it does;
 *  - in a semester the plan does not cover at all, every non-completed
 *    committed course stays put and loads that semester.
 */
export function existingLoadBasis(
  committedBySemester: ReadonlyMap<string, readonly string[]>,
  planSemesterIds: ReadonlySet<string>,
  opts: {
    isCompleted: (courseId: string) => boolean;
    isManaged: (courseId: string) => boolean;
  },
): Map<string, string[]> {
  const basis = new Map<string, string[]>();
  for (const [semesterId, courseIds] of committedBySemester) {
    const kept = [...new Set(courseIds)].filter((courseId) =>
      !opts.isCompleted(courseId)
      && (!planSemesterIds.has(semesterId) || !opts.isManaged(courseId)));
    if (kept.length) basis.set(semesterId, kept);
  }
  return basis;
}

/** Per-semester known load of plan + surviving existing placements. */
export function semesterLoads(
  semesters: readonly WorkloadSemester[],
  hoursOf: HoursOf,
  existingBySemester?: ReadonlyMap<string, readonly string[]>,
): SemesterLoad[] {
  const idsBySemester = new Map<string, Set<string>>();
  for (const semester of semesters) {
    const ids = idsBySemester.get(semester.semesterId) ?? new Set<string>();
    for (const courseId of semester.courseIds) ids.add(courseId);
    idsBySemester.set(semester.semesterId, ids);
  }
  for (const [semesterId, courseIds] of existingBySemester ?? new Map<string, readonly string[]>()) {
    const ids = idsBySemester.get(semesterId) ?? new Set<string>();
    for (const courseId of courseIds) ids.add(courseId);
    idsBySemester.set(semesterId, ids);
  }
  return [...idsBySemester].map(([semesterId, courseIds]) => {
    let hours = 0;
    const unknownCourseIds: string[] = [];
    for (const courseId of courseIds) {
      const known = hoursOf(courseId);
      if (typeof known === 'number' && Number.isFinite(known)) hours += known;
      else unknownCourseIds.push(courseId);
    }
    return { semesterId, hours, partial: unknownCourseIds.length > 0, unknownCourseIds };
  });
}

/** Peak / total / active periods over the same augmented-board basis. */
export function workloadOf(
  semesters: readonly WorkloadSemester[],
  hoursOf: HoursOf,
  existingBySemester?: ReadonlyMap<string, readonly string[]>,
): Workload {
  const loads = semesterLoads(semesters, hoursOf, existingBySemester);
  const unknownCourseIds = [...new Set(loads.flatMap((load) => load.unknownCourseIds))];
  return {
    peakHours: loads.length ? Math.max(...loads.map((load) => load.hours)) : 0,
    totalHours: loads.reduce((sum, load) => sum + load.hours, 0),
    // A semester holding only unknown-hours courses is still active.
    activePeriods: loads.filter((load) => load.hours > 0 || load.partial).length,
    partial: unknownCourseIds.length > 0,
    unknownCourseIds,
  };
}
