/**
 * Tests for api/ai/planner_actions.ts — enumerateActions action space.
 */

import { enumerateActions, addCourseActionsFor, isMovable, legalSemestersFor } from '../../api/ai/planner_actions';
import { requiredButUnplacedCourseIds } from '../../api/ai/planner_goals';
import { PlannerWorker } from '../../api/ai/planner_worker';
import { type ConstraintModel, emptyState } from '../../api/ai/planner_types';
import type { CourseProfile } from '../../api/ai/course_profile';

const SEMS = ['year_3_semester_a', 'year_3_semester_b', 'year_4_semester_a', 'year_4_semester_b'];

function profile(id: string, over: Partial<CourseProfile> = {}): CourseProfile {
  return {
    course_id: id, name_he: id, category_id: null, category_name_he: null,
    is_mandatory: false, course_type: 'elective', placement_policy: 'elective',
    hours: 4, offered_semesters: null, effective_allowed_semesters: null,
    recommended_semester: null, allowed_semesters: null, program_allowed_semesters: null,
    prerequisites: [], corequisites: [], syllabus_url: null, syllabus_available: false,
    syllabus_summary_he: null, syllabus_topics_he: [], assessment_type: null,
    workload_score: null, difficulty_score: 3, difficulty_level: null, grade_average: null,
    is_wanted: false, is_unwanted: false, excluded: false, exclusion_reason: null,
    data_confidence: 0.5,
    provenance: { source: null, data_quality: null, offering_source_url: null, name_source: null },
    ...over,
  };
}

function baseModel(over: Partial<ConstraintModel> = {}): ConstraintModel {
  const profiles = new Map<string, CourseProfile>();
  return {
    profiles,
    knownSemesterIds: SEMS,
    completedCourseIds: new Set(),
    requiredMandatoryCourseIds: [],
    categories: [],
    degreeRequiredHours: 185,
    priorHours: 0,
    maxHoursPerSemester: 22,
    hardCap: 26,
    disallowedCourseIds: new Set(),
    pinnedCourseIds: new Set(),
    wantedCourseIds: new Set(),
    ...over,
  };
}

describe('enumerateActions — Group 4 degree-fill null-hours guard', () => {
  it('does not include null-hours electives in degree-fill ADD_COURSE actions', () => {
    const profiles = new Map<string, CourseProfile>();
    profiles.set('NULL1', profile('NULL1', { hours: null as any }));
    profiles.set('NULL2', profile('NULL2', { hours: undefined as any }));
    profiles.set('ZERO1', profile('ZERO1', { hours: 0 }));

    const model = baseModel({ profiles, degreeRequiredHours: 10, priorHours: 0 });
    const state = emptyState(SEMS);

    const actions = enumerateActions(state, model);
    const addIds = actions.filter(a => a.type === 'ADD_COURSE').map(a => (a as any).courseId);

    expect(addIds).not.toContain('NULL1');
    expect(addIds).not.toContain('NULL2');
    expect(addIds).not.toContain('ZERO1');
  });

  it('terminates with STOP within maxSteps when only null-hours electives remain for degree fill', () => {
    // ponytail: kept from existing suite — verifies P0 fix 1.5
    const profiles = new Map<string, CourseProfile>();
    // A mandatory to ensure there's real content, but only null-hours electives for degree-fill gap
    profiles.set('MAND', profile('MAND', { is_mandatory: true, hours: 5, placement_policy: 'fixed',
      effective_allowed_semesters: ['year_3_semester_a'] }));
    profiles.set('NULL1', profile('NULL1', { hours: null as any }));
    profiles.set('NULL2', profile('NULL2', { hours: undefined as any }));

    const model = baseModel({
      profiles,
      requiredMandatoryCourseIds: ['MAND'],
      degreeRequiredHours: 100, // impossible to reach without real-hours electives
      priorHours: 0,
    });

    const worker = new PlannerWorker(model, undefined, { lookahead: false });
    worker.run(50, 'greedy');

    const trace = worker.getTrace();
    const stops = trace.filter(a => a.action === 'STOP');
    expect(stops.length).toBeGreaterThan(0);
    // Must have stopped, not looped forever
    expect(trace.length).toBeLessThanOrEqual(60);
  });
});

describe('enumerateActions — is_unwanted excluded from degree-fill', () => {
  it('does not include is_unwanted courses in degree-fill ADD_COURSE actions', () => {
    const profiles = new Map<string, CourseProfile>();
    profiles.set('BAD', profile('BAD', { is_unwanted: true, hours: 4 }));
    profiles.set('GOOD', profile('GOOD', { is_unwanted: false, hours: 4 }));

    const m = baseModel({ profiles, degreeRequiredHours: 8, priorHours: 0 });
    const state = emptyState(SEMS);

    const actions = enumerateActions(state, m);
    const addIds = actions.filter(a => a.type === 'ADD_COURSE').map(a => (a as any).courseId);

    expect(addIds).not.toContain('BAD');
    expect(addIds).toContain('GOOD');
  });

  it('still includes is_unwanted course as a category candidate when required', () => {
    // If BAD is the only candidate for a required category, it must still be enumerable.
    const profiles = new Map<string, CourseProfile>();
    profiles.set('BAD', profile('BAD', { is_unwanted: true, hours: 4, category_id: 'cat' }));

    const m = baseModel({
      profiles,
      categories: [{ id: 'cat', name: 'cat', required: 1, candidateIds: ['BAD'] }],
      degreeRequiredHours: 4,
    });
    const state = emptyState(SEMS);

    const actions = enumerateActions(state, m);
    const addIds = actions.filter(a => a.type === 'ADD_COURSE').map(a => (a as any).courseId);

    expect(addIds).toContain('BAD');
  });
});

describe('enumerateActions — REPLACE_COURSE', () => {
  it('includes REPLACE_COURSE mutation when a wanted course could replace a placed unwanted one', () => {
    // 'LOW' is placed (not wanted). 'HIGH' is available and wanted.
    // After fix: enumerateActions should emit REPLACE_COURSE { outId:'LOW', inId:'HIGH' }.
    const profiles = new Map<string, CourseProfile>();
    profiles.set('LOW', profile('LOW', { is_wanted: false, hours: 4, placement_policy: 'elective' }));
    profiles.set('HIGH', profile('HIGH', { is_wanted: true, hours: 4, placement_policy: 'elective' }));

    const m = baseModel({
      profiles,
      wantedCourseIds: new Set(['HIGH']),
      degreeRequiredHours: 4,
      priorHours: 4, // already satisfied so no degree-fill ADD_COURSE noise
    });

    const state = emptyState(SEMS);
    state.semesters['year_3_semester_a'] = ['LOW'];

    const actions = enumerateActions(state, m);
    const replacements = actions.filter(a => a.type === 'REPLACE_COURSE');

    expect(
      replacements.some(a => (a as any).outId === 'LOW' && (a as any).inId === 'HIGH'),
    ).toBe(true);
  });
});

describe('enumerateActions — required-prerequisite ADDs are restricted to useful semesters', () => {
  // Codex finding on PR #53: group 1b (unplaced prerequisites of a
  // reachable-but-unplaced mandatory course) proposed an ADD_COURSE action
  // for EVERY legal semester of the prerequisite, including ones that could
  // never satisfy the dependent mandatory course's strict-timing ordering.
  // A prerequisite legal in an early semester AND a late one (after the
  // mandatory course's own fixed semester) would still get an action
  // proposed for the late one — a legal-looking ADD that can never actually
  // unlock the mandatory course it exists to satisfy.
  it('does not propose ADDing a required prerequisite to a semester that could never satisfy its dependent', () => {
    const profiles = new Map<string, CourseProfile>();
    profiles.set('MAND', profile('MAND', {
      is_mandatory: true, hours: 2, course_type: 'mandatory', placement_policy: 'fixed',
      recommended_semester: 'year_3_semester_b', prerequisites: ['PREREQ'],
    }));
    // PREREQ is legal in year_3_semester_a (strictly before MAND's own
    // semester — useful) AND year_4_semester_a (strictly after — useless,
    // an ADD there can never satisfy MAND's ordering requirement).
    profiles.set('PREREQ', profile('PREREQ', {
      hours: 4, effective_allowed_semesters: ['year_3_semester_a', 'year_4_semester_a'],
    }));

    const m = baseModel({
      profiles,
      requiredMandatoryCourseIds: ['MAND'],
      degreeRequiredHours: 0, // already met — isolates group 1b from group 4's degree-fill noise
    });

    const state = emptyState(SEMS);
    const actions = enumerateActions(state, m);
    const prereqAdds = actions
      .filter(a => a.type === 'ADD_COURSE' && (a as any).courseId === 'PREREQ')
      .map(a => (a as any).semesterId);

    expect(prereqAdds).toEqual(['year_3_semester_a']);
  });

  // Codex finding on PR #53 (round 18): filtering group 1b's proposals to
  // useful semesters isn't enough on its own — while degree hours are still
  // short, group 4 (degree-hour fill) ALSO proposes an ADD for the same
  // required-but-unplaced prerequisite, via bestLegalSemester, which picks
  // purely by lowest CURRENT LOAD with no awareness of the boundary
  // requiredCourseSemesterBoundaries computed. If the useless (post-
  // dependent) legal semester happens to have lower load than the useful
  // one, group 4 proposes exactly the placement group 1b's filter exists to
  // exclude — and once the search takes it, the prerequisite is placed
  // (fully "consider()"-excluded from further consideration), permanently
  // blocking the dependent mandatory course.
  it('does not let degree-hour fill (group 4) propose an unconstrained ADD for a course already covered by group 1b', () => {
    const profiles = new Map<string, CourseProfile>();
    profiles.set('M', profile('M', {
      is_mandatory: true, hours: 2, course_type: 'mandatory', placement_policy: 'fixed',
      recommended_semester: 'year_3_semester_b', prerequisites: ['P'],
    }));
    // P is legal in year_3_semester_a (useful — before M) and
    // year_4_semester_a (useless — after M). FILLER pre-occupies
    // year_3_semester_a so it has HIGHER load than the empty
    // year_4_semester_a, making the useless semester bestLegalSemester's
    // pick if group 4 isn't excluded for this course.
    profiles.set('P', profile('P', {
      hours: 4, effective_allowed_semesters: ['year_3_semester_a', 'year_4_semester_a'],
    }));
    profiles.set('FILLER', profile('FILLER', { hours: 6 }));

    const m = baseModel({
      profiles,
      requiredMandatoryCourseIds: ['M'],
      degreeRequiredHours: 100, // stays "short" — keeps group 4 active
    });

    const state = emptyState(SEMS);
    state.semesters['year_3_semester_a'] = ['FILLER'];

    const actions = enumerateActions(state, m);
    const prereqAdds = actions
      .filter(a => a.type === 'ADD_COURSE' && (a as any).courseId === 'P')
      .map(a => (a as any).semesterId);

    expect(prereqAdds).toEqual(['year_3_semester_a']);
  });

  // Codex finding on PR #53 (round 22): the same "group 4 must not offer an
  // unconstrained ADD for a course group 1b already covers" gap applies
  // equally to group 2 (category candidates) and group 3 (wanted courses) —
  // neither had the exclusion, so a required-but-unplaced prerequisite that
  // ALSO happens to be a category candidate or explicitly wanted still got a
  // second, unfiltered proposal at every legal semester, including ones
  // group 1b's boundary filter deliberately excludes.
  it('does not let a not-yet-satisfied category (group 2) propose an unconstrained ADD for a course already covered by group 1b', () => {
    const profiles = new Map<string, CourseProfile>();
    profiles.set('M', profile('M', {
      is_mandatory: true, hours: 2, course_type: 'mandatory', placement_policy: 'fixed',
      recommended_semester: 'year_3_semester_b', prerequisites: ['P'],
    }));
    // P is legal in year_3_semester_a (useful — before M) and
    // year_4_semester_a (useless — after M), and is ALSO a category
    // candidate for an unsatisfied category — group 2's own loop has no
    // boundary awareness and would otherwise offer BOTH semesters.
    profiles.set('P', profile('P', {
      hours: 4, category_id: 'cat', effective_allowed_semesters: ['year_3_semester_a', 'year_4_semester_a'],
    }));

    const m = baseModel({
      profiles,
      requiredMandatoryCourseIds: ['M'],
      categories: [{ id: 'cat', name: 'cat', required: 1, candidateIds: ['P'] }],
    });

    const state = emptyState(SEMS);
    const actions = enumerateActions(state, m);
    const prereqAdds = actions
      .filter(a => a.type === 'ADD_COURSE' && (a as any).courseId === 'P')
      .map(a => (a as any).semesterId);

    expect(prereqAdds).toEqual(['year_3_semester_a']);
  });

  it('does not let a wanted course (group 3) propose an unconstrained ADD for a course already covered by group 1b', () => {
    const profiles = new Map<string, CourseProfile>();
    profiles.set('M', profile('M', {
      is_mandatory: true, hours: 2, course_type: 'mandatory', placement_policy: 'fixed',
      recommended_semester: 'year_3_semester_b', prerequisites: ['P'],
    }));
    profiles.set('P', profile('P', {
      hours: 4, effective_allowed_semesters: ['year_3_semester_a', 'year_4_semester_a'],
    }));

    const m = baseModel({
      profiles,
      requiredMandatoryCourseIds: ['M'],
      wantedCourseIds: new Set(['P']),
    });

    const state = emptyState(SEMS);
    const actions = enumerateActions(state, m);
    const prereqAdds = actions
      .filter(a => a.type === 'ADD_COURSE' && (a as any).courseId === 'P')
      .map(a => (a as any).semesterId);

    expect(prereqAdds).toEqual(['year_3_semester_a']);
  });

  // Codex finding on PR #53 (round 23): the boundary filter must apply to
  // group 1 (top-level required mandatory courses) too, not just group 1b —
  // a mandatory course that's ALSO another mandatory course's prerequisite
  // still needs to respect that dependent's strict-timing ordering. An
  // earlier version's group 1b explicitly skipped ids already in
  // requiredMandatoryCourseIds, assuming group 1 "already covers them" —
  // true for placement itself, but group 1 offered every legal semester
  // completely unfiltered, so a shared mandatory prerequisite could still be
  // placed at a semester that satisfies its own requirement while
  // permanently blocking its dependent.
  it('restricts a required mandatory course to a boundary-respecting semester when it is ALSO another required mandatory course\'s prerequisite', () => {
    const profiles = new Map<string, CourseProfile>();
    profiles.set('M2', profile('M2', {
      is_mandatory: true, hours: 2, course_type: 'mandatory', placement_policy: 'fixed',
      recommended_semester: 'year_3_semester_b', prerequisites: ['M1'],
    }));
    // M1 is legal in year_3_semester_a (useful — before M2) and
    // year_3_semester_b (useless — same semester as M2, not strictly before).
    profiles.set('M1', profile('M1', {
      is_mandatory: true, hours: 2, course_type: 'mandatory', placement_policy: 'flexible',
      effective_allowed_semesters: ['year_3_semester_a', 'year_3_semester_b'],
    }));

    const m = baseModel({ profiles, requiredMandatoryCourseIds: ['M2', 'M1'] });

    const state = emptyState(SEMS);
    const actions = enumerateActions(state, m);
    const m1Adds = actions
      .filter(a => a.type === 'ADD_COURSE' && (a as any).courseId === 'M1')
      .map(a => (a as any).semesterId);

    expect(m1Adds).toEqual(['year_3_semester_a']);
  });

  // Codex finding on PR #53 (round 19): when the SAME prerequisite is
  // needed by more than one reachable mandatory course, an earlier version
  // recorded the LARGEST boundary seen across the shared dependents — so a
  // placement after the stricter dependent's own boundary, but still before
  // the looser one, was wrongly offered. The prerequisite only gets placed
  // ONCE; landing it there would satisfy the looser dependent while
  // permanently blocking the stricter one (worse than not offering it).
  it('restricts a prerequisite shared by two dependents to a semester that satisfies BOTH, not just the looser one', () => {
    const profiles = new Map<string, CourseProfile>();
    profiles.set('M1', profile('M1', {
      is_mandatory: true, hours: 2, course_type: 'mandatory', placement_policy: 'fixed',
      recommended_semester: 'year_3_semester_b', prerequisites: ['P'],
    }));
    profiles.set('M2', profile('M2', {
      is_mandatory: true, hours: 2, course_type: 'mandatory', placement_policy: 'fixed',
      recommended_semester: 'year_4_semester_b', prerequisites: ['P'],
    }));
    // P is legal in year_3_semester_a (before BOTH M1 and M2's own
    // semesters — the only genuinely useful option) and year_4_semester_a
    // (before M2's semester, but NOT before M1's — placing P there would
    // satisfy M2 while permanently blocking M1).
    profiles.set('P', profile('P', {
      hours: 4, effective_allowed_semesters: ['year_3_semester_a', 'year_4_semester_a'],
    }));

    const m = baseModel({
      profiles,
      requiredMandatoryCourseIds: ['M1', 'M2'],
      degreeRequiredHours: 0, // already met — isolates group 1b
    });

    const state = emptyState(SEMS);
    const actions = enumerateActions(state, m);
    const prereqAdds = actions
      .filter(a => a.type === 'ADD_COURSE' && (a as any).courseId === 'P')
      .map(a => (a as any).semesterId);

    expect(prereqAdds).toEqual(['year_3_semester_a']);
  });
});

describe('enumerateActions — wanted course prerequisite chain (issue #75)', () => {
  // Issue #75: a wanted (soft) course whose own prerequisite is an ordinary
  // elective was never proposed once degree hours were already met — group 3
  // offers the wanted course (illegal without its prerequisite) and group 4
  // (the only group that could offer the bare prerequisite) is gated off.
  // PlannerWorker's finishing bundle recovery covers run() convergence, but
  // enumerateActions itself (lookahead rollout, beam/policy consumers) must
  // also offer the chain, boundary-filtered like group 1b, WITHOUT seeding
  // remainingMandatoryHours' reservation budget (planner_goals default).
  it('proposes the prerequisite of an unplaced wanted course even when degree hours are already met, only at useful semesters', () => {
    const profiles = new Map<string, CourseProfile>();
    profiles.set('FILLER', profile('FILLER', { hours: 9 }));
    profiles.set('WANTED', profile('WANTED', {
      hours: 4, is_wanted: true,
      effective_allowed_semesters: ['year_3_semester_b'], prerequisites: ['PREREQ'],
    }));
    // PREREQ is useful only in year_3_semester_a (strictly before WANTED's
    // semester); year_4_semester_a can never satisfy the ordering.
    profiles.set('PREREQ', profile('PREREQ', {
      hours: 4, effective_allowed_semesters: ['year_3_semester_a', 'year_4_semester_a'],
    }));

    const m = baseModel({
      profiles,
      wantedCourseIds: new Set(['WANTED']),
      degreeRequiredHours: 9, // already met by FILLER — group 4 is gated off
    });
    const state = emptyState(SEMS);
    state.semesters['year_3_semester_a'] = ['FILLER'];

    const actions = enumerateActions(state, m);
    const prereqAdds = actions
      .filter(a => a.type === 'ADD_COURSE' && (a as any).courseId === 'PREREQ')
      .map(a => (a as any).semesterId);
    expect(prereqAdds).toEqual(['year_3_semester_a']);
    // The wanted course itself is still proposed exactly once per legal semester.
    const wantedAdds = actions
      .filter(a => a.type === 'ADD_COURSE' && (a as any).courseId === 'WANTED')
      .map(a => (a as any).semesterId);
    expect(new Set(wantedAdds).size).toBe(wantedAdds.length);
    expect(wantedAdds.length).toBeGreaterThan(0);
  });

  it('proposes the full transitive prerequisite chain of a wanted course', () => {
    const profiles = new Map<string, CourseProfile>();
    profiles.set('FILLER', profile('FILLER', { hours: 9 }));
    profiles.set('WANTED', profile('WANTED', {
      hours: 4, is_wanted: true,
      effective_allowed_semesters: ['year_4_semester_b'], prerequisites: ['MID'],
    }));
    profiles.set('MID', profile('MID', {
      hours: 4, effective_allowed_semesters: ['year_4_semester_a'], prerequisites: ['BASE'],
    }));
    profiles.set('BASE', profile('BASE', {
      hours: 4, effective_allowed_semesters: ['year_3_semester_b'],
    }));

    const m = baseModel({
      profiles,
      wantedCourseIds: new Set(['WANTED']),
      degreeRequiredHours: 9,
    });
    const state = emptyState(SEMS);
    state.semesters['year_3_semester_a'] = ['FILLER'];

    const addIds = enumerateActions(state, m)
      .filter(a => a.type === 'ADD_COURSE')
      .map(a => (a as any).courseId);
    expect(addIds).toContain('MID');
    expect(addIds).toContain('BASE');
  });

  it('worker recovers wanted course + prerequisite end-to-end after both were removed (degree hours met)', () => {
    const profiles = new Map<string, CourseProfile>();
    profiles.set('MAND', profile('MAND', {
      is_mandatory: true, hours: 5, course_type: 'mandatory', placement_policy: 'fixed',
      effective_allowed_semesters: ['year_3_semester_a'],
    }));
    profiles.set('FLU1', profile('FLU1', { hours: 4 }));
    profiles.set('PREREQ', profile('PREREQ', { hours: 4 }));
    profiles.set('WANTED', profile('WANTED', {
      hours: 4, is_wanted: true, prerequisites: ['PREREQ'],
    }));

    const m = baseModel({
      profiles,
      requiredMandatoryCourseIds: ['MAND'],
      wantedCourseIds: new Set(['WANTED']),
      degreeRequiredHours: 9, // MAND + FLU1 already meet it
    });
    const state = emptyState(SEMS);
    state.semesters['year_3_semester_a'] = ['MAND', 'FLU1'];

    const worker = new PlannerWorker(m, state, { lookahead: false });
    worker.run(500, 'greedy');
    const placed = Object.values(worker.getPlan().semesters).flat();
    expect(placed).toContain('PREREQ');
    expect(placed).toContain('WANTED');
    expect(worker.validateCandidate().valid).toBe(true);
  });
});

describe('requiredButUnplacedCourseIds — wanted chain is opt-in only (issue #75)', () => {
  it('default (reservation-budget) seeding excludes a soft wanted chain; opt-in includes it', () => {
    const profiles = new Map<string, CourseProfile>();
    profiles.set('WANTED', profile('WANTED', {
      hours: 4, is_wanted: true,
      effective_allowed_semesters: ['year_3_semester_b'], prerequisites: ['PREREQ'],
    }));
    profiles.set('PREREQ', profile('PREREQ', {
      hours: 4, effective_allowed_semesters: ['year_3_semester_a'],
    }));
    const m = baseModel({ profiles, wantedCourseIds: new Set(['WANTED']), degreeRequiredHours: 9 });
    const state = emptyState(SEMS);
    // remainingMandatoryHours / category reservation call the default — a soft
    // preference must not reserve degree capacity.
    expect([...requiredButUnplacedCourseIds(state, m)]).toEqual([]);
    expect([...requiredButUnplacedCourseIds(state, m, { includeWantedCoursePrereqChain: true })].sort())
      .toEqual(['PREREQ', 'WANTED']);
  });
});

describe('TAU CS 2026/27 annual research workshop placement hold', () => {
  const id = '0368-3569';
  const model = baseModel({
    programId: 'computer_science', catalogYear: 2027,
    profiles: new Map([[id, profile(id, { hours: 5, offered_semesters: ['A', 'B'] })]]),
    wantedCourseIds: new Set([id]),
  });
  it('does not offer new independent semester actions or move', () => {
    expect(legalSemestersFor(model, id)).toEqual([]);
    expect(addCourseActionsFor(model, id)).toEqual([]);
    expect(isMovable(model, id)).toBe(false);
    expect(enumerateActions(emptyState(SEMS), model)
      .filter(a => a.type === 'ADD_COURSE' && a.courseId === id)).toEqual([]);
  });
  it('does not alter other program years', () => {
    expect(addCourseActionsFor({ ...model, catalogYear: 2028 }, id).length).toBeGreaterThan(0);
    expect(addCourseActionsFor({ ...model, programId: 'other' }, id).length).toBeGreaterThan(0);
  });
});
