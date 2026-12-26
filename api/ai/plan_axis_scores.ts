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
 * Market axis: there is NO precise, citable per-specialization labor-market
 * dataset (CBS publishes engineer vacancies only in aggregate; no per-skill
 * open-jobs/salary series), and the student decided (2026-12-23) against a
 * salary snapshot. The axis therefore reports a DIRECTIONAL demand estimate
 * per specialization area in Israel (high / medium-high / medium) — e.g.
 * robotics is generally better rewarded than the electric-company track —
 * always labelled as an estimate, never a salary/jobs figure, never with a
 * fabricated source or percentage. When no specialization area is identified
 * in the plan's courses, it says so explicitly instead of guessing.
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

/** Directional demand level — an ordinal estimate, not a measured figure. */
export type MarketDemandLevel = 'high' | 'medium_high' | 'medium';

export const MARKET_DEMAND_LEVEL_LABELS_HE: Record<MarketDemandLevel, string> = {
  high: 'גבוה',
  medium_high: 'בינוני־גבוה',
  medium: 'בינוני',
};

/** Shown wherever the estimate appears, so it can never read as a statistic. */
export const MARKET_ESTIMATE_DISCLAIMER_HE = 'הערכה כיוונית — לא נתון שכר/משרות מדויק';

export type MarketAxisScore =
  | {
      status: 'directional_estimate';
      level: MarketDemandLevel;
      /** Dominant specialization (focus-area) ids behind the estimate. */
      areas: string[];
      /** Ready Hebrew line, disclaimer included. */
      labelHe: string;
    }
  | { status: 'unknown_area'; labelHe: string };

/**
 * Directional demand estimate by specialization area in Israel. General
 * industry direction only (hi-tech / defense / robotics / AI / chips are
 * generally better rewarded than traditional utilities and manufacturing);
 * deliberately coarse, with no salary, jobs count, percentage or source —
 * none exists at this resolution, and inventing one would be fabrication.
 */
export const MARKET_DEMAND_ESTIMATE_BY_AREA: Record<string, MarketDemandLevel> = {
  // Generally high demand / reward
  ml_ai: 'high',
  computer_systems: 'high',
  vlsi: 'high',
  robotics: 'high',
  signal_processing: 'high',
  // Medium-high
  control_systems: 'medium_high',
  communications: 'medium_high',
  circuits_electronics: 'medium_high',
  optics_photonics: 'medium_high',
  bioelectronics: 'medium_high',
  mechanical_design: 'medium_high',
  strength_analysis: 'medium_high',
  finite_elements: 'medium_high',
  // Medium (stable, generally less rewarded — e.g. the electric-company track)
  energy_power: 'medium',
  energy: 'medium',
  thermal_systems: 'medium',
  heat_transfer: 'medium',
  fluids: 'medium',
  manufacturing: 'medium',
  materials: 'medium',
  biomechanics: 'medium',
  electromagnetics: 'medium',
  quantum_engineering: 'medium',
};

const FOCUS_AREA_LABELS_HE: Record<string, string> = {
  strength_analysis: 'אנליזות חוזק',
  finite_elements: 'אלמנטים סופיים',
  mechanical_design: 'תכן מכני',
  heat_transfer: 'מעבר חום',
  thermal_systems: 'מערכות תרמיות',
  fluids: 'מכניקת הזורמים',
  control_systems: 'בקרה',
  manufacturing: 'ייצור',
  materials: 'חומרים',
  biomechanics: 'ביומכניקה',
  energy: 'אנרגיה',
  robotics: 'רובוטיקה',
  communications: 'תקשורת',
  signal_processing: 'עיבוד אותות',
  ml_ai: 'למידת מכונה ובינה מלאכותית',
  circuits_electronics: 'מעגלים ואלקטרוניקה',
  electromagnetics: 'אלקטרומגנטיות',
  vlsi: 'VLSI',
  optics_photonics: 'אופטיקה ופוטוניקה',
  bioelectronics: 'ביו־אלקטרוניקה',
  quantum_engineering: 'הנדסה קוונטית',
  energy_power: 'אנרגיה והספק',
  computer_systems: 'מערכות מחשב',
  algorithms: 'אלגוריתמים',
  data_structures: 'מבני נתונים',
  theory_of_computation: 'מודלים חישוביים ותאוריה',
  software_engineering: 'הנדסת תוכנה',
  compilers: 'קומפילציה',
  mathematics: 'מתמטיקה',
  probability_statistics: 'הסתברות וסטטיסטיקה',
};

const LEVEL_ORDINAL: Record<MarketDemandLevel, number> = { medium: 1, medium_high: 2, high: 3 };

/**
 * The market rank score: the estimate's ordinal level, or null when no area
 * was identified (disclosed no-evidence, ranks below any estimate — the same
 * unknown rule as the grade axis). Coarse on purpose: ranking on a finer
 * invented scale would pretend to precision the estimate does not have.
 */
export function marketAxisRankScore(axis: MarketAxisScore): number | null {
  return axis.status === 'directional_estimate' ? LEVEL_ORDINAL[axis.level] : null;
}

export interface PlanAxisScores {
  grade: GradeAxisScore;
  market: MarketAxisScore;
}

export interface AxisCourseProfile {
  hours: number | null;
  grade_average: number | null;
  is_mandatory?: boolean;
  /** Specialization (focus-area) ids evidenced by the course syllabus. */
  marketAreas?: readonly string[];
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
    market: marketAxisScore(courseIds, profileOf),
  };
}

/**
 * Directional estimate for one plan: hours-weighted over the specialization
 * areas its courses evidence. Electives carry the specialization signal, so
 * non-mandatory courses are used when any of them identifies an area;
 * mandatory courses are only a fallback. A course evidencing several areas
 * splits its weight between them. No identified area = explicit
 * `unknown_area`, never a guessed level.
 */
function marketAxisScore(
  courseIds: readonly string[],
  profileOf: (courseId: string) => AxisCourseProfile | undefined,
): MarketAxisScore {
  const withAreas = courseIds
    .map((courseId) => ({ profile: profileOf(courseId) }))
    .filter(({ profile }) => (profile?.marketAreas ?? []).some(
      (area) => MARKET_DEMAND_ESTIMATE_BY_AREA[area],
    ));
  const electives = withAreas.filter(({ profile }) => !profile?.is_mandatory);
  const basis = electives.length ? electives : withAreas;
  if (!basis.length) {
    return {
      status: 'unknown_area',
      labelHe: 'שוק עבודה: לא זוהה תחום התמחות בקורסי התוכנית, לכן אין הערכת ביקוש',
    };
  }
  const weightByArea = new Map<string, number>();
  for (const { profile } of basis) {
    const areas = [...new Set(profile!.marketAreas ?? [])]
      .filter((area) => MARKET_DEMAND_ESTIMATE_BY_AREA[area]);
    const hours = typeof profile!.hours === 'number' && profile!.hours > 0 ? profile!.hours : 1;
    for (const area of areas) {
      weightByArea.set(area, (weightByArea.get(area) ?? 0) + hours / areas.length);
    }
  }
  let weightedOrdinal = 0;
  let totalWeight = 0;
  for (const [area, weight] of weightByArea) {
    weightedOrdinal += LEVEL_ORDINAL[MARKET_DEMAND_ESTIMATE_BY_AREA[area]] * weight;
    totalWeight += weight;
  }
  const mean = weightedOrdinal / totalWeight;
  const level: MarketDemandLevel = mean >= 2.5 ? 'high' : mean >= 1.5 ? 'medium_high' : 'medium';
  const areas = [...weightByArea.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, 2)
    .map(([area]) => area);
  const areaNames = areas.map((area) => FOCUS_AREA_LABELS_HE[area] ?? area).join(', ');
  return {
    status: 'directional_estimate',
    level,
    areas,
    labelHe: `ביקוש בשוק העבודה: ${MARKET_DEMAND_LEVEL_LABELS_HE[level]} (${areaNames}) — ${MARKET_ESTIMATE_DISCLAIMER_HE}`,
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
