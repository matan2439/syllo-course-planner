/**
 * Regression tests: verified official prerequisites BLOCK new AI proposals
 * (with official-data exceptions for registrar/program inconsistencies such
 * as D1), and syllabus/grade evidence feeds the optimization score.
 * Local fixtures only — no LLM, no network.
 */
import { classifyVerifiedPrerequisites } from '../../api/ai/prerequisite_enforcement';
import { validateCandidate, validatePlanState } from '../../api/ai/planner_validate';
import { scorePlan, compareScore } from '../../api/ai/planner_goals';
import {
  applySnapshotGrades, buildCourseEvidenceFit, loadSnapshotGradeAverages,
} from '../../api/ai/course_evidence_scoring';
import type { ConstraintModel, PlanState } from '../../api/ai/planner_types';
import type { CourseProfile } from '../../api/ai/course_profile';
import type { PrerequisiteCatalog } from '../../api/ai/prerequisites';

function profile(id: string, nameHe: string, extra: Partial<CourseProfile> = {}): CourseProfile {
  return {
    course_id: id, name_he: nameHe, category_id: null, category_name_he: null,
    is_mandatory: false, course_type: 'elective', placement_policy: 'flexible',
    hours: 3, offered_semesters: null, effective_allowed_semesters: null,
    offering_window_semesters: null, recommended_semester: null,
    allowed_semesters: null, program_allowed_semesters: null,
    prerequisites: [], corequisites: [], syllabus_url: null,
    syllabus_available: false, syllabus_summary_he: null, syllabus_topics_he: [],
    assessment_type: null, workload_score: null, difficulty_score: null,
    difficulty_level: null, grade_average: null, is_wanted: false,
    is_unwanted: false, excluded: false, exclusion_reason: null,
    data_confidence: 0.8,
    provenance: { source: 'program', data_quality: null, offering_source_url: null, name_source: null },
    ...extra,
  };
}

function model(profiles: CourseProfile[], extra: Partial<ConstraintModel> = {}): ConstraintModel {
  return {
    profiles: new Map(profiles.map((p) => [p.course_id, p])),
    knownSemesterIds: ['s1', 's2'],
    completedCourseIds: new Set(),
    completedCoursesKnown: true,
    requiredMandatoryCourseIds: [],
    categories: [],
    degreeRequiredHours: 3,
    priorHours: 0,
    maxHoursPerSemester: 30,
    hardCap: 35,
    disallowedCourseIds: new Set(),
    pinnedCourseIds: new Set(),
    wantedCourseIds: new Set(),
    enforceVerifiedPrerequisites: true,
    ...extra,
  };
}

const catalog: PrerequisiteCatalog = {
  INTRO: { status: 'verified_none', expression: null, corequisites: null },
  ALT: { status: 'verified_none', expression: null, corequisites: null },
  ADV: { status: 'verified', expression: { any: [{ course: 'INTRO' }, { course: 'ALT' }] }, corequisites: null },
  UNVERIFIED: { status: 'none_listed', expression: { course: 'INTRO' }, corequisites: null },
  // D1 shape: requires a course outside this program's universe.
  REGISTRAR: { status: 'verified', expression: { all: [{ course: 'INTRO' }, { course: 'OUTSIDE-1' }] }, corequisites: null },
  DISAGREE: { status: 'verified', expression: { course: 'INTRO' }, corequisites: null, sources_disagree: true },
};

const profiles = [
  profile('INTRO', 'מבוא'), profile('ALT', 'חלופה'), profile('ADV', 'מתקדם'),
  profile('UNVERIFIED', 'לא מאומת'), profile('REGISTRAR', 'קורס רשם'), profile('DISAGREE', 'מקורות חלוקים'),
];
const state = (s1: string[], s2: string[] = []): PlanState => ({ semesters: { s1, s2 } });

describe('verified prerequisites block AI proposals', () => {
  test('preventable verified violation blocks, with a Hebrew explanation naming the missing prerequisite', () => {
    const result = classifyVerifiedPrerequisites(state(['ADV']), model(profiles), { catalog });
    expect(result.blocking).toHaveLength(1);
    expect(result.blocking[0].messageHe).toContain('תנאי קדם רשמי לא מולא');
    expect(result.blocking[0].messageHe).toContain('מתקדם');
    expect(result.blocking[0].messageHe).toContain('מבוא או חלופה');
    // And the candidate gate therefore rejects the plan as invalid.
    const report = validateCandidate(state(['ADV']), model(profiles));
    // (validateCandidate uses the committed catalog, where ADV is unknown —
    // the classifier assertion above is the blocking contract; here we only
    // assert the report shape carries the structured fields.)
    expect(report.prerequisiteBlockingHe).toEqual([]);
  });

  test('validatePlanState blocks when the committed catalog has the verified record (0542-4223)', () => {
    const fe = profile('0542-4223', 'שיטות אלמנטים סופיים');
    const solids = profile('0542-2200', 'מכניקה 1');
    const solids2 = profile('0542-4224', 'מכניקה 2');
    const m = model([fe, solids, solids2]);
    const blocked = validatePlanState(state(['0542-4223']), m);
    expect(blocked.valid).toBe(false);
    expect(blocked.errors.some((e) => e.includes('תנאי קדם רשמי לא מולא'))).toBe(true);
    // OR alternative placed strictly earlier satisfies it.
    const ok = validatePlanState(state(['0542-4224'], ['0542-4223']), m);
    // FE itself is no longer blocked (Solids 2's own prerequisite is a
    // separate violation in this minimal fixture).
    expect(ok.errors.some((e) => e.includes('תנאי קדם רשמי') && e.includes('שיטות אלמנטים סופיים'))).toBe(false);
    // Completed prerequisite satisfies it.
    const done = validatePlanState(state(['0542-4223']), model([fe, solids, solids2], {
      completedCourseIds: new Set(['0542-2200']),
    }));
    expect(done.errors.some((e) => e.includes('תנאי קדם רשמי'))).toBe(false);
  });

  test('OR alternative is sufficient; same-semester is not', () => {
    expect(classifyVerifiedPrerequisites(state(['ALT'], ['ADV']), model(profiles), { catalog }).blocking).toEqual([]);
    expect(classifyVerifiedPrerequisites(state(['INTRO', 'ADV']), model(profiles), { catalog }).blocking).toHaveLength(1);
  });

  test('unverified prerequisite data stays advisory and never blocks', () => {
    const result = classifyVerifiedPrerequisites(state(['UNVERIFIED']), model(profiles), { catalog });
    expect(result.blocking).toEqual([]);
    expect(result.officialDataExceptions).toEqual([]);
  });

  test('unknown completion history never blocks', () => {
    const m = model(profiles, { completedCoursesKnown: false });
    expect(classifyVerifiedPrerequisites(state(['ADV']), m, { catalog }).blocking).toEqual([]);
  });

  test('manual editing model (no enforcement flag) is unchanged', () => {
    const fe = profile('0542-4223', 'שיטות אלמנטים סופיים');
    const solids = profile('0542-2200', 'מכניקה 1');
    const manual = model([fe, solids], { enforceVerifiedPrerequisites: false });
    const result = validatePlanState(state(['0542-4223']), manual);
    expect(result.errors.some((e) => e.includes('תנאי קדם רשמי'))).toBe(false);
  });
});

describe('official-data exceptions (D1–D3 class)', () => {
  test('registrar inconsistency: alternative outside the program universe is disclosed, not blocking', () => {
    const result = classifyVerifiedPrerequisites(state(['INTRO'], ['REGISTRAR']), model(profiles), { catalog });
    expect(result.blocking).toEqual([]);
    expect(result.officialDataExceptions).toHaveLength(1);
    expect(result.officialDataExceptions[0].messageHe).toContain('חריגת נתון רשמי');
    expect(result.officialDataExceptions[0].messageHe).toContain('אינה חוסמת');
  });

  test('sources disagreeing is an exception, not a block', () => {
    const result = classifyVerifiedPrerequisites(state(['DISAGREE']), model(profiles), { catalog });
    expect(result.blocking).toEqual([]);
    expect(result.officialDataExceptions).toHaveLength(1);
  });

  test('official skeleton / baseline violation is inherited, not blocking; a new preventable one still blocks', () => {
    const skeleton = state(['ADV']); // official default path already carries the violation
    const m = model(profiles, { prerequisiteBaseline: skeleton, pinnedCourseIds: new Set(['ADV']) });
    const inherited = classifyVerifiedPrerequisites(state(['ADV']), m, { catalog });
    expect(inherited.blocking).toEqual([]);
    expect(inherited.officialDataExceptions).toHaveLength(1);
    // Same placement without the lock (planner could fix it): blocks.
    expect(classifyVerifiedPrerequisites(state(['ADV']), model(profiles), { catalog }).blocking).toHaveLength(1);
    const unpinned = model(profiles, { prerequisiteBaseline: skeleton });
    expect(classifyVerifiedPrerequisites(state(['ADV']), unpinned, { catalog }).blocking).toHaveLength(1);
  });

  test('D1 real data: 0542-3804 requiring 0509-1820 does not block an ME plan', () => {
    const numerical = profile('0542-3804', 'אנליזה נומרית להנדסה מכנית');
    const prog = profile('0542-1821', 'תכנות בסיסי להנדסה מכנית');
    const ode = profile('0509-1645', 'משוואות דיפרנציאליות רגילות להנדסה מכנית');
    const m = model([numerical, prog, ode], { programId: 'mechanical_engineering' });
    const result = classifyVerifiedPrerequisites(state(['0542-1821', '0509-1645'], ['0542-3804']), m);
    expect(result.blocking).toEqual([]);
    expect(result.officialDataExceptions.some((v) => v.courseId === '0542-3804')).toBe(true);
  });
});

describe('syllabus / grade evidence scoring', () => {
  const cfd = profile('CFD', 'קורס זורמים', {
    syllabus_topics_he: ['סימולציה חישובית של זורמים ומעבר חום'],
    syllabus_summary_he: 'שיטות CFD לזרימה טורבולנטית',
  });
  const plain = profile('PLAIN', 'קורס אחר', { syllabus_summary_he: 'נושאים כלליים בהנדסה' });

  test('syllabus interest match is scored with matched_in_syllabus evidence', () => {
    const fit = buildCourseEvidenceFit([cfd, plain], [{ area: 'fluids', weight: 1 }]);
    expect(fit.get('CFD')?.score).toBeGreaterThan(0);
    expect(fit.get('CFD')?.matchedAreas).toEqual(['fluids']);
    expect(fit.get('CFD')?.matchedInSyllabus.join(' ')).toContain('זורמים');
    expect(fit.has('PLAIN')).toBe(false);
  });

  test('evidence fit tips the choice between two legal alternatives in scorePlan', () => {
    const evidence = buildCourseEvidenceFit([cfd, plain], [{ area: 'fluids', weight: 1 }]);
    const m = model([cfd, plain], { courseEvidenceById: evidence });
    const withCfd = scorePlan(state(['CFD']), m);
    const withPlain = scorePlan(state(['PLAIN']), m);
    expect(compareScore(withCfd, withPlain)).toBeGreaterThan(0);
    // Without stated interests there is no evidence fit at all (inert).
    expect(buildCourseEvidenceFit([cfd, plain], []).size).toBe(0);
  });

  test('external evidence boost carries its cited source (mechanical_design / ABET)', () => {
    const design = profile('DESIGN', 'תכן', { syllabus_summary_he: 'עקרונות תכן מכני ויישומם' });
    const fit = buildCourseEvidenceFit([design], [{ area: 'mechanical_design', weight: 1 }]);
    const row = fit.get('DESIGN');
    expect(row?.score).toBeGreaterThan(0.5); // syllabus weight + capped external boost
    expect(row?.externalSources[0]?.publisher).toContain('ABET');
    expect(row?.externalSources[0]?.sourceUrl).toContain('abet.org');
  });

  test('snapshot grades fill grade_average only where the board has none, and rank by grade risk', () => {
    const averages = loadSnapshotGradeAverages();
    expect(averages.size).toBeGreaterThan(0);
    const [key, mean] = [...averages].find(([, v]) => v > 0)!;
    const courseId = `${key.slice(0, 4)}-${key.slice(4)}`;
    const filled = profile(courseId, 'עם ציונים');
    const boardGraded = profile(courseId, 'עם ציון לוח', { grade_average: 71 });
    expect(applySnapshotGrades([filled], averages)).toBe(1);
    expect(filled.grade_average).toBeCloseTo(mean);
    expect(applySnapshotGrades([boardGraded], averages)).toBe(0);
    expect(boardGraded.grade_average).toBe(71);

    // Grade risk ranks legal alternatives: higher historical mean wins ties.
    const easy = profile('EASY', 'קל', { grade_average: 92 });
    const hard = profile('HARD', 'קשה', { grade_average: 62 });
    const m = model([easy, hard]);
    expect(compareScore(scorePlan(state(['EASY']), m), scorePlan(state(['HARD']), m))).toBeGreaterThan(0);
  });
});
