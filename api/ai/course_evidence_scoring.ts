/**
 * Deterministic evidence scoring for the AI planner's optimization — the
 * syllabus/grades/"internet" inputs that used to be read-only LLM tools and
 * never fed `build_plan`.
 *
 * What enters the score (all local, committed data; NO network at plan time):
 *  1. Syllabus interest match: the student's stated focus areas are matched
 *     against the syllabus text the board already carries per course
 *     (topics / summary / assessment / structure — sourced from the official
 *     TAU syllabus pages, ims.tau.ac.il). A match yields `matchedInSyllabus`
 *     evidence quoting the syllabus text that matched.
 *  2. Historical grades/difficulty: the committed grade snapshots
 *     (data/grades/snapshots/{tauplus,arazim}.json — TAU+/ארזים, refreshed
 *     offline by scripts/refresh_grade_snapshots.ts) fill `grade_average`
 *     for courses the board itself carries no grade for, so the existing
 *     difficulty/comfort tiebreaker (planner_goals.comfortCost) ranks legal
 *     alternatives by real grade risk instead of treating them as unknown.
 *  3. Already-collected external evidence: cached, cited goal→capability
 *     relationships (external_context_evidence.ts) modestly boost the
 *     syllabus fit of the capability they attest, with the source carried
 *     into the explanation. No general web search, no new provider.
 *
 * What does NOT enter: live syllabus/grade fetches, raw external text,
 * course titles as interest evidence, and anything that could override
 * legality, degree quota, mandatory courses or explicit user choices — this
 * score only ranks otherwise-legal alternatives inside the existing
 * lexicographic `interest_fit` slot (below completion/requirements/legality/
 * preferences), with a bounded per-course weight.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import type { AcademicFocusArea } from './academic_interest_profile';
import type { CourseProfile } from './course_profile';
import { getExternalContextEvidence } from './external_context_evidence';
import { gradeCourseKey, parseArazim, parseTauPlus } from './course_insights/grades';
import { normalizeHebrew } from './planning_intent';
import type { AxisCourseProfile } from './plan_axis_scores';

/** Bounded weights: syllabus evidence can tip a choice between legal
 *  alternatives, never outweigh an explicit preference or a requirement. */
export const SYLLABUS_FIT_WEIGHT = 0.5;
export const EXTERNAL_EVIDENCE_MAX_BOOST = 0.25;

/** Focus area → syllabus search terms (Hebrew + English). Deterministic and
 *  reviewable; a course scores only when its own syllabus text contains a term. */
export const FOCUS_SYLLABUS_TERMS: Partial<Record<AcademicFocusArea, string[]>> = {
  strength_analysis: ['חוזק', 'מאמצים', 'מכניקת המוצק', 'strength of materials', 'stress analysis'],
  finite_elements: ['אלמנטים סופיים', 'finite element', 'fem'],
  mechanical_design: ['תכן מכני', 'תכן הנדסי', 'mechanical design', 'engineering design'],
  heat_transfer: ['מעבר חום', 'heat transfer', 'הולכת חום', 'הסעת חום'],
  thermal_systems: ['תרמודינמיקה', 'מערכות תרמיות', 'thermodynamics', 'thermal'],
  fluids: ['מכניקת זורמים', 'זרימה', 'fluid mechanics', 'cfd', 'חישובית של זורמים'],
  control_systems: ['בקרה', 'מערכות בקרה', 'control systems', 'משוב'],
  manufacturing: ['ייצור', 'עיבוד שבבי', 'manufacturing', 'הדפסת תלת'],
  materials: ['חומרים', 'מדע החומרים', 'materials science', 'מטלורגיה'],
  biomechanics: ['ביומכניקה', 'biomechanics', 'ביורפואי'],
  energy: ['אנרגיה', 'energy systems', 'אנרגיה מתחדשת'],
  robotics: ['רובוטיקה', 'robotics', 'רובוט'],
  communications: ['תקשורת', 'communications', 'אפנון'],
  signal_processing: ['עיבוד אותות', 'signal processing', 'אותות'],
  ml_ai: ['למידת מכונה', 'machine learning', 'בינה מלאכותית', 'רשתות נוירונים'],
  circuits_electronics: ['מעגלים', 'אלקטרוניקה', 'circuits', 'מגברים'],
  electromagnetics: ['אלקטרומגנטיות', 'electromagnetics', 'שדות אלקטרומגנטיים', 'אנטנות'],
  vlsi: ['vlsi', 'מעגלים משולבים', 'integrated circuits'],
  optics_photonics: ['אופטיקה', 'optics', 'פוטוניקה', 'לייזר'],
  bioelectronics: ['ביואלקטרוניקה', 'bioelectronics', 'אותות ביולוגיים'],
  quantum_engineering: ['קוונטי', 'quantum'],
  energy_power: ['מערכות הספק', 'power systems', 'רשת חשמל'],
  computer_systems: ['מערכות מחשב', 'computer systems', 'מערכות הפעלה', 'ארכיטקטורת מחשב'],
};

export interface CourseEvidenceFit {
  courseId: string;
  /** Bounded score contribution for the interest_fit slot. */
  score: number;
  /** Syllabus text that matched a stated interest (the matched_in_syllabus evidence). */
  matchedInSyllabus: string[];
  /** Focus areas the syllabus matched. */
  matchedAreas: AcademicFocusArea[];
  /** Cited external sources that boosted this course, when any. */
  externalSources: Array<{ publisher: string; sourceUrl: string; extractedEvidence: string }>;
}

const syllabusTextOf = (profile: CourseProfile): string[] => {
  const details = profile.syllabus_details;
  return [
    ...(details?.topics_he ?? profile.syllabus_topics_he ?? []),
    details?.summary_he ?? profile.syllabus_summary_he ?? '',
    details?.assessment_he ?? '',
    details?.structure_he ?? '',
    ...(details?.complexity_notes_he ?? []),
  ].filter((t) => typeof t === 'string' && t.trim().length > 0);
};

/**
 * Per-course evidence fit for the student's focus areas, from local syllabus
 * text (+ cited external-evidence boost). Empty when no focus is stated or
 * no syllabus matches — the planner is then byte-identical to before.
 */
export function buildCourseEvidenceFit(
  profiles: Iterable<CourseProfile>,
  focusAreas: ReadonlyArray<{ area: AcademicFocusArea; weight?: number }>,
): Map<string, CourseEvidenceFit> {
  const out = new Map<string, CourseEvidenceFit>();
  const wanted = focusAreas.filter((f) => (f.weight ?? 1) > 0 && FOCUS_SYLLABUS_TERMS[f.area]?.length);
  if (!wanted.length) return out;

  // Already-collected external evidence per capability (focus area). The
  // engineering-design cache entry attests the mechanical_design capability.
  const externalByArea = new Map<AcademicFocusArea, ReturnType<typeof getExternalContextEvidence>>();
  for (const { area } of wanted) {
    const rows = [
      ...getExternalContextEvidence(area),
      ...(area === 'mechanical_design' ? getExternalContextEvidence('engineering_design') : []),
    ].filter((row) => row.capability === area);
    if (rows.length) externalByArea.set(area, rows);
  }

  for (const profile of profiles) {
    const fields = syllabusTextOf(profile).map((text) => ({
      text,
      norm: normalizeHebrew(text).toLowerCase(),
    }));
    if (!fields.length) continue;
    let score = 0;
    const matchedInSyllabus: string[] = [];
    const matchedAreas: AcademicFocusArea[] = [];
    const externalSources: CourseEvidenceFit['externalSources'] = [];
    for (const { area, weight } of wanted) {
      const terms = FOCUS_SYLLABUS_TERMS[area]!.map((t) => normalizeHebrew(t).toLowerCase());
      const hit = fields.find((field) => terms.some((term) => term && field.norm.includes(term)));
      if (!hit) continue;
      matchedAreas.push(area);
      if (matchedInSyllabus.length < 3) matchedInSyllabus.push(hit.text.trim().slice(0, 200));
      let contribution = SYLLABUS_FIT_WEIGHT * (weight ?? 1);
      for (const row of externalByArea.get(area) ?? []) {
        contribution += Math.min(
          EXTERNAL_EVIDENCE_MAX_BOOST,
          SYLLABUS_FIT_WEIGHT * row.strength * row.confidence,
        ) * (weight ?? 1);
        if (!externalSources.some((s) => s.sourceUrl === row.sourceUrl)) {
          externalSources.push({
            publisher: row.publisher,
            sourceUrl: row.sourceUrl,
            extractedEvidence: row.extractedEvidence,
          });
        }
      }
      score += contribution;
    }
    if (score > 0) {
      out.set(profile.course_id, {
        courseId: profile.course_id, score, matchedInSyllabus, matchedAreas, externalSources,
      });
    }
  }
  return out;
}

const syllabusAreasCache = new WeakMap<CourseProfile, AcademicFocusArea[]>();

/**
 * Every focus area the course's own syllabus text evidences (same terms and
 * same syllabus-only rule as the interest fit — never the course title).
 * This is the specialization signal behind the directional market-demand
 * estimate (plan_axis_scores); cached per profile object because candidate
 * ranking asks for it per course per candidate.
 */
export function syllabusFocusAreas(profile: CourseProfile): AcademicFocusArea[] {
  const cached = syllabusAreasCache.get(profile);
  if (cached) return cached;
  const fields = syllabusTextOf(profile).map((text) => normalizeHebrew(text).toLowerCase());
  const areas = (Object.keys(FOCUS_SYLLABUS_TERMS) as AcademicFocusArea[]).filter((area) => {
    const terms = FOCUS_SYLLABUS_TERMS[area]!.map((t) => normalizeHebrew(t).toLowerCase());
    return fields.some((field) => terms.some((term) => term && field.includes(term)));
  });
  syllabusAreasCache.set(profile, areas);
  return areas;
}

/** The per-course input planAxisScores needs, market areas included. */
export function axisProfileOf(profile: CourseProfile | undefined): AxisCourseProfile | undefined {
  if (!profile) return undefined;
  return {
    hours: profile.hours,
    grade_average: profile.grade_average,
    is_mandatory: profile.is_mandatory,
    marketAreas: syllabusFocusAreas(profile),
  };
}

// ── historical grades from the committed snapshots ───────────────────────────

const SNAPSHOT_FILES = [
  { source: 'tauplus', file: join(__dirname, '..', '..', 'data', 'grades', 'snapshots', 'tauplus.json'), parse: parseTauPlus },
  { source: 'arazim', file: join(__dirname, '..', '..', 'data', 'grades', 'snapshots', 'arazim.json'), parse: parseArazim },
] as const;

let cachedGradeAverages: Map<string, number> | undefined;

/**
 * Course key (8 digits) → student-weighted historical mean grade, from the
 * committed TAU+/ארזים snapshots only. Loaded once, lazily; absent files
 * simply yield no data. No network — refresh stays an offline script.
 */
export function loadSnapshotGradeAverages(): Map<string, number> {
  if (cachedGradeAverages) return cachedGradeAverages;
  const sums = new Map<string, { weighted: number; weight: number }>();
  for (const { source, file, parse } of SNAPSHOT_FILES) {
    let courses: Record<string, unknown> = {};
    try {
      courses = (JSON.parse(readFileSync(file, 'utf8')) as { courses?: Record<string, unknown> }).courses ?? {};
    } catch { continue; }
    for (const [key, payload] of Object.entries(courses)) {
      for (const record of parse(source, key, payload)) {
        const entry = sums.get(key) ?? { weighted: 0, weight: 0 };
        const weight = record.students ?? 1;
        entry.weighted += record.mean * weight;
        entry.weight += weight;
        sums.set(key, entry);
      }
    }
  }
  cachedGradeAverages = new Map(
    [...sums].filter(([, v]) => v.weight > 0).map(([key, v]) => [key, v.weighted / v.weight]),
  );
  return cachedGradeAverages;
}

/**
 * Fill `grade_average` from the snapshots for profiles the board carries no
 * grade for (board data always wins). Returns how many profiles were filled.
 * This is what lets difficulty/comfort scoring see grade risk for the whole
 * catalog instead of only the courses the board happened to enrich.
 */
export function applySnapshotGrades(
  profiles: Iterable<CourseProfile>,
  averages: Map<string, number> = loadSnapshotGradeAverages(),
): number {
  let filled = 0;
  for (const profile of profiles) {
    if (profile.grade_average != null) continue;
    const mean = averages.get(gradeCourseKey(profile.course_id));
    if (mean != null && mean > 0) {
      profile.grade_average = mean;
      filled++;
    }
  }
  return filled;
}
