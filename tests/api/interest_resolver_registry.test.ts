/**
 * Interest-profile resolver from registry capabilities (program-onboarding
 * extraction #2): every registry capability is a known AcademicFocusArea, CS
 * declares capabilities derived from its spec's mandatory courses/categories,
 * an unknown program gets none, and topic-profile resolver selection is by
 * registry base with ME/EE behavior unchanged and no cross-program fallback.
 */
import { PROGRAM_REGISTRY, isServableProgramId } from '../../shared/programs';
import { loadLocalBoardJson } from '../../api/ai/board_loader';
import {
  ACADEMIC_FOCUS_AREAS,
  isAcademicFocusArea,
  normalizeAcademicInterestProfile,
} from '../../api/ai/academic_interest_profile';
import { CAPABILITY_ONTOLOGY, capabilitiesFor } from '../../api/ai/semantic_course_extraction';
import {
  buildCourseFitByIdFromTopicProfiles,
  buildGeneratePlanInterestEvaluation,
} from '../../api/ai/generate_plan_interest_evaluation';
import { loadMechanicalEngineering2027Catalog } from '../../api/ai/course_catalog';
import {
  getMechanicalEngineering2027TopicProfiles,
  getElectricalEngineering2027TopicProfiles,
  getScopedProgramTopicProfiles,
} from '../../api/ai/course_topic_profiles_static';
import { groundedTopicsForFocusAreas } from '../../api/ai/focus_topic_objective';
import { TOPIC_IDS } from '../../api/ai/course_topics';
import {
  TOPIC_INTEREST_LABELS_HE,
  TOPIC_INTEREST_LABELS_EN,
} from '../../api/ai/preference_elicitation';
import { inferFocusAreasFromText } from '../../api/ai/course_topic_profile_inference';

const ME_CAPABILITIES = [
  'mechanical_design', 'strength_analysis', 'finite_elements', 'heat_transfer',
  'thermal_systems', 'fluids', 'control_systems', 'manufacturing', 'materials',
  'biomechanics', 'energy', 'robotics',
];
const EE_CAPABILITIES = [
  'signal_processing', 'vlsi', 'electromagnetics', 'communications', 'ml_ai',
  'circuits_electronics', 'optics_photonics', 'bioelectronics',
  'quantum_engineering', 'energy_power', 'computer_systems',
];

test('every registry capability is recognized; only hidden drafts may be unseeded', () => {
  for (const program of PROGRAM_REGISTRY) {
    // Source mapping may precede ontology extraction, but an open/public program
    // must still declare capabilities. This is not a release-gate waiver.
    if (program.status !== 'draft' || program.publicPlanner) {
      expect(program.capabilities.length).toBeGreaterThan(0);
    }
    for (const capability of program.capabilities) {
      expect(isAcademicFocusArea(capability)).toBe(true);
    }
    expect(capabilitiesFor(program.id)).toEqual(program.capabilities);
  }
});

test('unseeded hidden drafts stay unavailable in production and never inherit another degree’s topics', () => {
  const previous = process.env.VERCEL_ENV;
  process.env.VERCEL_ENV = 'production';
  try {
    for (const program of PROGRAM_REGISTRY.filter(p => p.capabilities.length === 0)) {
      expect(program.status).toBe('draft');
      expect(program.publicPlanner).not.toBe(true);
      expect(isServableProgramId(program.id)).toBe(false);
      expect(loadLocalBoardJson(program.id)).toBeNull();
      expect(capabilitiesFor(program.id)).toEqual([]);
      const plan = [{ semester_id: 'year_1_semester_a', course_ids: ['0542-4010'] }];
      expect(buildGeneratePlanInterestEvaluation(plan,
        { focusAreas: [{ area: 'strength_analysis', weight: 1 }] }, program.id).unmatchedCourseIds)
        .toEqual(['0542-4010']);
      expect(buildCourseFitByIdFromTopicProfiles({ semesters: [
        { courses: [{ course_id: '0542-4010' }] },
      ] }, ['solid_mechanics'], program.id)).toBeUndefined();
    }
  } finally {
    if (previous === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = previous;
  }
});

test('capabilitiesFor(computer_science_2027) is non-empty and spec-derived', () => {
  expect(capabilitiesFor('computer_science_2027')).toEqual([
    'algorithms', 'data_structures', 'theory_of_computation',
    'software_engineering', 'compilers', 'computer_systems', 'ml_ai',
    'mathematics', 'probability_statistics',
  ]);
});

test('ME and EE capabilities are unchanged (equivalence)', () => {
  for (const id of [
    'mechanical_engineering_2027',
    'mechanical_engineering_2025',
    'mechanical_engineering_biomedical_track_2025',
  ]) {
    expect(capabilitiesFor(id)).toEqual(ME_CAPABILITIES);
  }
  expect(capabilitiesFor('electrical_engineering_2027')).toEqual(EE_CAPABILITIES);
});

test('unknown / synthetic program returns [] with no program branch', () => {
  expect(capabilitiesFor('synthetic_degree_2099')).toEqual([]);
  expect(capabilitiesFor('')).toEqual([]);
});

test('CAPABILITY_ONTOLOGY is exactly ACADEMIC_FOCUS_AREAS (derived, not re-listed)', () => {
  expect(CAPABILITY_ONTOLOGY).toBe(ACADEMIC_FOCUS_AREAS);
});

test('CS focus areas survive interest-profile normalization', () => {
  const profile = normalizeAcademicInterestProfile({
    focusAreas: capabilitiesFor('computer_science_2027').map((area) => ({ area, weight: 1 })),
  });
  expect(profile.focusAreas.map((f) => f.area).sort())
    .toEqual([...capabilitiesFor('computer_science_2027')].sort());
});

describe('topic-profile resolver selection by registry base', () => {
  const meBoard = {
    semesters: [{
      semester_id: 'year_1_semester_a',
      courses: loadMechanicalEngineering2027Catalog().map((c) => ({ course_id: c.courseId })),
    }],
  };
  const eeBoard = {
    semesters: [{ semester_id: 'year_3_semester_a', courses: [{ course_id: '0512-4200' }] }],
  };

  test('ME ids and a missing program id resolve identically (historical default)', () => {
    const baseline = buildCourseFitByIdFromTopicProfiles(meBoard, ['solid_mechanics']);
    expect(baseline).toBeDefined();
    for (const id of [
      'mechanical_engineering_2027',
      'mechanical_engineering_2025',
      'mechanical_engineering_biomedical_track_2025',
    ]) {
      expect(buildCourseFitByIdFromTopicProfiles(meBoard, ['solid_mechanics'], id))
        .toEqual(baseline);
    }
  });

  test('EE id resolves against the EE catalog, unchanged', () => {
    const fit = buildCourseFitByIdFromTopicProfiles(
      eeBoard, ['signal_processing'], 'electrical_engineering_2027',
    );
    expect(fit?.get('0512-4200')).toBeGreaterThan(0);
  });

  test('unknown explicit id gets an empty catalog, not the ME fallback', () => {
    expect(buildCourseFitByIdFromTopicProfiles(meBoard, ['solid_mechanics'], 'synthetic_degree_2099'))
      .toBeUndefined();
    const evaluation = buildGeneratePlanInterestEvaluation(
      [{ semester_id: 'year_1_semester_a', course_ids: ['0542-4010'] }],
      { focusAreas: [{ area: 'algorithms', weight: 1 }] },
      'synthetic_degree_2099',
    );
    expect(evaluation.unmatchedCourseIds).toEqual(['0542-4010']);
  });

  test('CS id resolves against the CS catalog (algorithms course scores)', () => {
    const csBoard = {
      semesters: [{ semester_id: 'year_3_semester_a', courses: [{ course_id: '0368-4210' }] }],
    };
    const fit = buildCourseFitByIdFromTopicProfiles(csBoard, ['algorithms'], 'computer_science_2027');
    expect(fit?.get('0368-4210')).toBeGreaterThan(0);
    // No cross-program fallback: an ME topic finds nothing in the CS catalog.
    expect(buildCourseFitByIdFromTopicProfiles(meBoard, ['solid_mechanics'], 'computer_science_2027'))
      .toBeUndefined();
  });

  test('IE id resolves against the IE catalog (logistics course scores)', () => {
    const ieBoard = {
      semesters: [{ semester_id: 'year_3_semester_a', courses: [{ course_id: '0571-4153' }] }],
    };
    const fit = buildCourseFitByIdFromTopicProfiles(
      ieBoard, ['operations_logistics'], 'industrial_engineering_2027',
    );
    expect(fit?.get('0571-4153')).toBeGreaterThan(0);
    const evaluation = buildGeneratePlanInterestEvaluation(
      [{ semester_id: 'year_3_semester_a', course_ids: ['0571-4153', '0571-4175'] }],
      {
        focusAreas: [
          { area: 'operations_logistics', weight: 1 },
          { area: 'management', weight: 1 },
        ],
      },
      'industrial_engineering_2027',
    );
    expect(evaluation.alignment.matchedCourseIds.sort()).toEqual(['0571-4153', '0571-4175']);
  });
});

describe('interest areas audit — every degree, every capability (2026-12-28)', () => {
  const profilesFor = (id: string) =>
    id.startsWith('mechanical')
      ? getMechanicalEngineering2027TopicProfiles()
      : id.startsWith('electrical')
        ? getElectricalEngineering2027TopicProfiles()
        : getScopedProgramTopicProfiles(id);

  test('IE capabilities are the dedicated areas above the three official clusters', () => {
    expect(capabilitiesFor('industrial_engineering_2027')).toEqual([
      'operations_logistics', 'management', 'information_systems_data',
      'manufacturing', 'probability_statistics', 'ml_ai',
    ]);
  });

  test('every capability of ME/EE/CS/IE maps to at least one catalog course', () => {
    for (const id of [
      'mechanical_engineering_2027', 'electrical_engineering_2027',
      'computer_science_2027', 'industrial_engineering_2027',
    ]) {
      const counts = new Map<string, number>();
      for (const profile of Object.values(profilesFor(id))) {
        for (const topic of profile.topics) {
          counts.set(topic.area, (counts.get(topic.area) ?? 0) + 1);
        }
      }
      for (const capability of capabilitiesFor(id)) {
        expect({ id, capability, courses: counts.get(capability) ?? 0 })
          .toEqual({ id, capability, courses: expect.any(Number) });
        expect(counts.get(capability) ?? 0).toBeGreaterThan(0);
      }
    }
  });

  test('CS/IE profiles stay inside their declared vocabulary', () => {
    for (const id of ['computer_science_2027', 'industrial_engineering_2027']) {
      const caps = new Set(capabilitiesFor(id));
      for (const profile of Object.values(getScopedProgramTopicProfiles(id))) {
        for (const topic of profile.topics) expect(caps.has(topic.area)).toBe(true);
      }
    }
  });

  test('every capability reaches the AI assistant as a grounded topic with labels', () => {
    for (const program of PROGRAM_REGISTRY) {
      for (const capability of program.capabilities) {
        const topics = groundedTopicsForFocusAreas([{ area: capability as never }]);
        expect(topics.length).toBeGreaterThan(0);
      }
    }
    for (const topicId of TOPIC_IDS) {
      expect(TOPIC_INTEREST_LABELS_HE[topicId]).toBeTruthy();
      expect(TOPIC_INTEREST_LABELS_EN[topicId]).toBeTruthy();
    }
  });

  test('user free text resolves CS/IE areas', () => {
    expect(inferFocusAreasFromText('להתמקד בלוגיסטיקה ושרשרת אספקה')).toContain('operations_logistics');
    expect(inferFocusAreasFromText('מערכות מידע ונתוני עתק')).toContain('information_systems_data');
    expect(inferFocusAreasFromText('אלגוריתמים וסיבוכיות')).toContain('algorithms');
    expect(inferFocusAreasFromText('אלגוריתמים וסיבוכיות')).toContain('theory_of_computation');
  });
});
