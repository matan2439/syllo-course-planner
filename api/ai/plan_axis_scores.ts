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
