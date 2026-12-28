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

  test('CS and unknown explicit ids get an empty catalog, not the ME fallback', () => {
    for (const id of ['computer_science_2027', 'synthetic_degree_2099']) {
      expect(buildCourseFitByIdFromTopicProfiles(meBoard, ['solid_mechanics'], id))
        .toBeUndefined();
      const evaluation = buildGeneratePlanInterestEvaluation(
        [{ semester_id: 'year_1_semester_a', course_ids: ['0542-4010'] }],
        { focusAreas: [{ area: 'algorithms', weight: 1 }] },
        id,
      );
      expect(evaluation.unmatchedCourseIds).toEqual(['0542-4010']);
    }
  });
});
