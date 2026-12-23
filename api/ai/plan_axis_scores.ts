/**
 * Numeric per-axis scores for a plan alternative, so alternatives can be
 * compared on the axes the student actually weighs — not only by label.
 *
 * Grade axis: hours-weighted mean of historical course grade averages
 * (TAU+/Arazim snapshots via CourseProfile.grade_average) over the placed
 * courses that HAVE data, always reported with its coverage (graded hours /
 * total known hours, courses with data / total courses). A course without
 * grade data is excluded from the mean and visible in the coverage — it is
 * never silently treated as 0 or as a perfect score. Lecturer-level data
 * exists in course_insights but does not reach the planner profile, so this
 * axis does not claim it.
 *
 * Market axis: there is currently NO precise, citable per-specialization
 * labor-market dataset in the repo (CBS publishes engineer vacancies only in
 * aggregate; no per-skill open-jobs/salary series). The axis therefore
 * reports an explicit `no_data` status instead of a fabricated number, until
 * a sourced snapshot (source + date + scope) is ingested offline.
 */

export interface GradeAxisScore {
  /** Hours-weighted historical grade average, or null when no placed course has grade data. */
  value: number | null;
  /** Known weekly hours of placed courses that have grade data. */
  gradedHours: number;
  /** Known weekly hours of all placed courses. */
  totalHours: number;
  coursesWithData: number;
  coursesTotal: number;
}

export interface MarketAxisScore {
  status: 'no_data';
}

export interface PlanAxisScores {
  grade: GradeAxisScore;
  market: MarketAxisScore;
}

export interface AxisCourseProfile {
  hours: number | null;
  grade_average: number | null;
}

export function planAxisScores(
  semesters: readonly { courseIds: readonly string[] }[],
  profileOf: (courseId: string) => AxisCourseProfile | undefined,
): PlanAxisScores {
  const courseIds = [...new Set(semesters.flatMap((semester) => semester.courseIds))];
  let weightedSum = 0;
  let gradedHours = 0;
  let totalHours = 0;
  let coursesWithData = 0;
  for (const courseId of courseIds) {
    const profile = profileOf(courseId);
    const hours = typeof profile?.hours === 'number' && Number.isFinite(profile.hours) ? profile.hours : null;
    if (hours !== null) totalHours += hours;
    const grade = profile?.grade_average;
    if (typeof grade === 'number' && Number.isFinite(grade) && hours !== null && hours > 0) {
      weightedSum += grade * hours;
      gradedHours += hours;
      coursesWithData += 1;
    }
  }
  return {
    grade: {
      value: gradedHours > 0 ? Math.round((weightedSum / gradedHours) * 100) / 100 : null,
      gradedHours,
      totalHours,
      coursesWithData,
      coursesTotal: courseIds.length,
    },
    market: { status: 'no_data' },
  };
}

/**
 * The student's stated axis weights (0..1, from the intake profile). Absent /
 * null / 0 means the student did not ask for that axis to steer ranking —
 * there is deliberately NO fixed default weight for either axis.
 */
export interface AxisWeights {
  gradeAverage?: number | null;
  marketDemand?: number | null;
}

/**
 * Weight tiers, following the repo's ranking philosophy (grounded_objective_set):
 * a stated weight selects a ranking TIER, it is not an invented trade rate
 * between incommensurable axes.
 *   - 'off'  (absent/0): the axis does not participate; legacy order exactly.
 *   - 'low'  (0 < w < 0.5): the axis only breaks ties the soft terms left.
 *   - 'high' (w >= 0.5): the axis is compared before the soft remainder
 *     (interest fit / balance / comfort) — still strictly AFTER the hard
 *     prefix (completion, requirements, legality, quota) and after confirmed
 *     grounded objectives, so it can never make an illegal plan win.
 */
export type AxisWeightTier = 'off' | 'low' | 'high';

export function axisWeightTier(weight: number | null | undefined): AxisWeightTier {
  if (typeof weight !== 'number' || !Number.isFinite(weight) || weight <= 0) return 'off';
  return weight >= 0.5 ? 'high' : 'low';
}

/** Minimum share of known placed hours that must carry grade data to rank on it. */
export const GRADE_RANK_MIN_COVERAGE = 0.5;

/**
 * The grade-axis rank score, or null when the evidence is too thin to rank on:
 * no grade data, or data covering less than half the known placed hours (one
 * easy course must not let a plan claim a high average). Null is disclosed
 * no-evidence, never a fabricated number; in ranking it sits below any
 * evidenced score, the same unknown-counts-zero rule as grounded objectives.
 */
export function gradeAxisRankScore(axis: GradeAxisScore): number | null {
  if (axis.value === null || axis.totalHours <= 0) return null;
  if (axis.gradedHours / axis.totalHours < GRADE_RANK_MIN_COVERAGE) return null;
  return axis.value;
}

/**
 * Confirmed grade/market weights from a planning profile's objectives.
 * Unconfirmed inferred priorities never steer ranking; absent weights stay
 * absent (no fixed default), and undefined means "no axis steering at all".
 */
export function axisWeightsFromObjectives(
  objectives: readonly { id: string; weight: number; confirmed: boolean }[],
): AxisWeights | undefined {
  const weightOf = (id: string) => objectives.find((o) => o.id === id && o.confirmed)?.weight;
  const gradeAverage = weightOf('grade_average');
  const marketDemand = weightOf('market_demand');
  return gradeAverage === undefined && marketDemand === undefined
    ? undefined
    : { gradeAverage: gradeAverage ?? null, marketDemand: marketDemand ?? null };
}
