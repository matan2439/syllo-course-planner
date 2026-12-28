import { evaluateDegreeRules, type DegreeRule } from '../../shared/planner/degree-rules';
import {
  COMPLETENESS_DEGREE_RULE_KINDS,
  DEGREE_RULE_KINDS,
  EARLY_WINDOW_DEGREE_RULE_KINDS,
  EVALUATED_DEGREE_RULE_KINDS,
  EXPLANATORY_DEGREE_RULE_KINDS,
  EXPLANATORY_RULE_PARAMS,
  classifyDegreeRule,
  degreeRulePlannerSeverity,
  isCompletenessDegreeRuleKind,
  isDegreeRuleKind,
  isExplanatoryDegreeRuleKind,
  summarizeDegreeRules,
  validateDegreeRule,
} from '../../shared/planner/degree-rule-schema';
import eeSpec from '../../data/degrees/tau/electrical_engineering/2027/spec.json';
import meSpec from '../../data/degrees/tau/mechanical_engineering/2027/spec.json';
import csSpec from '../../data/degrees/tau/computer_science/2027/spec.json';
import eeMainBoard from '../../data/boards/electrical_engineering_2027.json';
import eeEarlyBoard from '../../data/boards/electrical_engineering_years_1_2_2027.json';
import meMainBoard from '../../data/boards/mechanical_engineering_2027.json';

const eeRules = eeSpec.course_rules as unknown as DegreeRule[];
const meRules = meSpec.course_rules as unknown as DegreeRule[];
const csRules = csSpec.course_rules as unknown as DegreeRule[];
const byClassification = (rules: DegreeRule[], classification: string) =>
  rules.filter(r => classifyDegreeRule(r) === classification).map(r => r.rule_id);

describe('degree rule schema', () => {
  test('kind registry mirrors the spec schema and nests evaluated/early kinds', () => {
    expect(DEGREE_RULE_KINDS).toHaveLength(15);
    expect(new Set(DEGREE_RULE_KINDS).size).toBe(15);
    for (const kind of EVALUATED_DEGREE_RULE_KINDS) expect(isDegreeRuleKind(kind)).toBe(true);
    for (const kind of EARLY_WINDOW_DEGREE_RULE_KINDS) {
      expect(EVALUATED_DEGREE_RULE_KINDS).toContain(kind);
    }
    // Degree-wide minima never ride an early window board.
    expect(EARLY_WINDOW_DEGREE_RULE_KINDS).not.toContain('distinct_categories');
    expect(isDegreeRuleKind('future_rule')).toBe(false);
    // Every recorded kind is either evaluated (can pass/fail) or
    // explanatory (structured needs_review only), never both: 10 + 4 = 14.
    expect(EVALUATED_DEGREE_RULE_KINDS).toHaveLength(11);
    expect([...EXPLANATORY_DEGREE_RULE_KINDS].sort()).toEqual([
      'general_requirement_exemption', 'language_requirement',
      'prerequisite_policy', 'prerequisite_substitute',
    ]);
    for (const kind of EXPLANATORY_DEGREE_RULE_KINDS) {
      expect(isDegreeRuleKind(kind)).toBe(true);
      expect(EVALUATED_DEGREE_RULE_KINDS).not.toContain(kind);
      expect(isExplanatoryDegreeRuleKind(kind)).toBe(true);
      expect(EXPLANATORY_RULE_PARAMS[kind].length).toBeGreaterThan(0);
    }
    expect(isExplanatoryDegreeRuleKind('mutually_exclusive')).toBe(false);
  });

  test('every real EE, ME and CS rule is a known kind with a sound recorded shape', () => {
    for (const rule of [...eeRules, ...meRules, ...csRules]) {
      expect(isDegreeRuleKind(rule.kind)).toBe(true);
      const validation = validateDegreeRule(rule);
      // Malformed here means "recorded but not interpretable" (the global
      // year-progression, the CS year-two gate), never a broken record:
      // those are the only rules allowed issues.
      if (!['year-progression', 'year-two-gate'].includes(rule.rule_id)) {
        expect(validation.issues).toEqual([]);
        expect(validation.valid).toBe(true);
      }
    }
  });

  test('EE classification is pinned: 13 evaluated, 4 compound, 1 malformed, 3 unsupported', () => {
    expect(summarizeDegreeRules(eeRules)).toEqual({
      evaluated: 13,
      evaluated_with_unmodeled_params: 4,
      malformed: 1,
      unsupported_kind: 3,
    });
    expect(byClassification(eeRules, 'evaluated')).toEqual([
      // core-four: the within-track-12/labs params duplicated
      // group_minimums.track, so the rule records only the distinct-track
      // core minimum and evaluates fully. labs: the distinct_categories
      // alternative route (third lab) is evaluated data.
      'core-four-distinct-tracks',
      'labs-two-distinct-tracks',
      'excl-0512-4264-0368-3235',
      'excl-0512-1820-0368-2161',
      'excl-0512-4400-0512-4495',
      'excl-0512-4402-0368-2162',
      'excl-0512-4861-0512-4860',
      // Resolved by name from the self-referential printed note (05124506).
      'excl-0512-4506-0512-4507',
      // cohort_restriction branch: window checked, personal conditions
      // named as missing evidence; unselected passes.
      'cohort-spring-0512-4162',
      // year-0509-4010: min_average/admission_interview are recognized
      // eligibility params on year_restriction (cohort pattern).
      'year-0509-4010',
      'year-0512-3000',
      'window-0512-4013',
      'cohort-0512-4013',
    ]);
    expect(byClassification(eeRules, 'evaluated_with_unmodeled_params')).toEqual([
      // annual/study_duration/load_limit branches: modeled core, but the
      // approval/baseline/level conditions stay unmodeled, so these can
      // never pass — their status stays needs_review as before.
      'load-min-75pct-approval',
      'duration-8-semesters',
      'duration-extension',
      'graduate-courses-max-2-per-semester',
    ]);
    expect(byClassification(eeRules, 'malformed')).toEqual([
      'year-progression',
    ]);
  });

  test('ME classification is pinned: 5 evaluated, 4 compound, 1 malformed, 4 unsupported', () => {
    expect(summarizeDegreeRules(meRules)).toEqual({
      evaluated: 5,
      evaluated_with_unmodeled_params: 4,
      malformed: 1,
      unsupported_kind: 4,
    });
    expect(byClassification(meRules, 'evaluated'))
      .toEqual(['annual-0542-3792', 'cohort-excellence-0542-4011-0542-4012',
        'equiv-0542-1510-0509-1510', 'window-0542-2500', 'year-0509-4010']);
  });

  test('CS classification is pinned: 7 evaluated, 1 compound, 1 malformed, 3 unsupported', () => {
    expect(summarizeDegreeRules(csRules)).toEqual({
      evaluated: 7,
      evaluated_with_unmodeled_params: 1,
      malformed: 1,
      unsupported_kind: 3,
    });
    // The מרחיבי דעת cap and both overlap pairs are evaluator-enforced as
    // data since 2026-12-27; the three registration/admission cohort rules
    // joined them 2026-12-28 (closing the registration known_gap), and the
    // annual workshop span classifies evaluated but stays enforced_by=none
    // (the board carries it as one single-semester entry).
    expect(byClassification(csRules, 'evaluated')).toEqual([
      'merhivei-daat-max-one',
      'excl-0368-3273-0365-2304',
      'excl-0368-3095-0368-3079',
      'admission-0368-3245-interview',
      'registration-0368-4178-lecturer-approval',
      'cohort-0368-3569-research-track',
      'annual-0368-3569',
    ]);
    expect(byClassification(csRules, 'evaluated_with_unmodeled_params'))
      .toEqual(['registration-overlap-approval']);
  });

  test('classification agrees with the evaluator on every real rule', () => {
    for (const rule of [...eeRules, ...meRules, ...csRules]) {
      const classification = classifyDegreeRule(rule);
      const contexts = [
        {},
        { completedCourseIds: rule.course_ids },
        { placements: rule.course_ids.map(courseId => ({ courseId, semesterId: 7 })) },
      ];
      const statuses = contexts.map(c => evaluateDegreeRules([rule], c)[0].status);
      if (classification === 'unsupported_kind' || classification === 'malformed') {
        expect(statuses).toEqual(['needs_review', 'needs_review', 'needs_review']);
      } else if (classification === 'evaluated_with_unmodeled_params') {
        expect(statuses).not.toContain('pass');
      } else if (rule.kind === 'distinct_categories') {
        // Completeness minimum: empty fails, selecting every listed
        // course meets the count and the distinct-category matching.
        expect(statuses[0]).toBe('fail');
        expect(statuses[1]).toBe('pass');
      } else {
        // Evaluated exclusion/timing rules do not require taking a course.
        expect(statuses[0]).toBe('pass');
      }
    }
  });

  test('unmodeled params are named, so a compound rule shows what blocks pass', () => {
    // core-four and year-0509-4010 carry no unmodeled params anymore: the
    // track-12 minimum lives in group_minimums.track, and the average /
    // interview are recognized eligibility params.
    const core = eeRules.find(r => r.rule_id === 'core-four-distinct-tracks')!;
    expect(validateDegreeRule(core).unmodeledParams).toEqual([]);
    const year = eeRules.find(r => r.rule_id === 'year-0509-4010')!;
    expect(validateDegreeRule(year).unmodeledParams).toEqual([]);
    const load = eeRules.find(r => r.rule_id === 'load-min-75pct-approval')!;
    expect([...validateDegreeRule(load).unmodeledParams].sort()).toEqual([
      'approval',
      'default_load',
    ]);
  });

  test('synthetic malformed and unknown rules classify like the evaluator treats them', () => {
    const rule = (kind: string, course_ids: string[], params: Record<string, unknown> = {}): DegreeRule =>
      ({ rule_id: 'test-rule', kind, course_ids, params });
    expect(classifyDegreeRule(rule('mutually_exclusive', ['a']))).toBe('malformed');
    expect(classifyDegreeRule(rule('mutually_exclusive', ['a', 'a']))).toBe('malformed');
    expect(classifyDegreeRule(rule('mutually_exclusive', ['a', 'b']))).toBe('evaluated');
    expect(classifyDegreeRule(rule('equivalent_to', ['a']))).toBe('malformed');
    expect(classifyDegreeRule(rule('equivalent_to', ['a', 'a']))).toBe('malformed');
    expect(classifyDegreeRule(rule('equivalent_to', ['a', 'b']))).toBe('evaluated');
    expect(classifyDegreeRule(rule('equivalent_to', ['a', 'b'], { requires: ['approval'] })))
      .toBe('evaluated_with_unmodeled_params');
    expect(classifyDegreeRule(rule('year_restriction', ['a'], { rule: 'progression' }))).toBe('malformed');
    expect(classifyDegreeRule(rule('offering_window', ['a'], {}))).toBe('malformed');
    expect(classifyDegreeRule(rule('distinct_categories', ['a'], {
      min_courses: 1, min_distinct_categories: 1, category_members: { x: ['b'] },
    }))).toBe('malformed');
    // language_requirement is deliberately not evaluated: no language-of-
    // instruction data exists, so it can never pass/fail. A sound shape is
    // unsupported_kind (structured needs_review); a bad shape is malformed.
    expect(classifyDegreeRule(rule('language_requirement', [], { language: 'en', min_courses: 2 })))
      .toBe('unsupported_kind');
    expect(classifyDegreeRule(rule('language_requirement', [], { min_courses: 2 })))
      .toBe('malformed');
    // The other three explanatory kinds follow the same contract: a sound
    // recorded shape is unsupported_kind (never evaluated), a bad shape is
    // malformed, and unmodeled extras are named.
    expect(classifyDegreeRule(rule('prerequisite_substitute', ['a', 'b'],
      { course: 'a', accepted_prerequisite: 'b' }))).toBe('unsupported_kind');
    expect(classifyDegreeRule(rule('prerequisite_substitute', ['a'], {
      from_category: 'cs_core', to_category: 'cs_elective', one_way: true,
      reverse_allowed: false, also_completes_total_from: ['cs_elective', 'cs_core'],
    }))).toBe('unsupported_kind');
    expect(classifyDegreeRule(rule('prerequisite_substitute', ['a', 'b'], {})))
      .toBe('malformed');
    expect(classifyDegreeRule(rule('prerequisite_substitute', ['a', 'b'],
      { course: 'a', accepted_prerequisite: 'c' }))).toBe('malformed');
    expect(classifyDegreeRule(rule('prerequisite_substitute', ['a'],
      { from_category: 'x', to_category: 'x' }))).toBe('malformed');
    expect(validateDegreeRule(rule('prerequisite_substitute', ['a', 'b'],
      { course: 'a', accepted_prerequisite: 'b', mystery: 1 })).unmodeledParams)
      .toEqual(['mystery']);
    expect(classifyDegreeRule(rule('general_requirement_exemption', [],
      { program: 'music_tech', requirement: 'general_requirement' })))
      .toBe('unsupported_kind');
    expect(classifyDegreeRule(rule('general_requirement_exemption', [],
      { program: 'music_tech' }))).toBe('malformed');
    expect(classifyDegreeRule(rule('prerequisite_policy', [], {
      prerequisite_may_be_concurrent: true, satisfied_by: 'attending',
    }))).toBe('unsupported_kind');
    expect(classifyDegreeRule(rule('prerequisite_policy', [], {
      applies_to: ['active reserve duty'], rule: 'may take conditionally',
    }))).toBe('unsupported_kind');
    expect(classifyDegreeRule(rule('prerequisite_policy', [], {}))).toBe('malformed');
    expect(classifyDegreeRule(rule('prerequisite_policy', [],
      { applies_to: 'active reserve duty' }))).toBe('malformed');
    // The real explanatory rules are exactly the unsupported inventory:
    // EE language + both policies, ME exemption + substitute + both
    // policies, CS category substitute + language + prereq policy (the
    // registration known_gap closed into recorded rules 2026-12-28).
    expect(byClassification(eeRules, 'unsupported_kind')).toEqual([
      'english-two-courses', 'prereq-before-or-concurrent',
      'prereq-conditional-reserve-or-eligible-student',
    ]);
    expect(byClassification(meRules, 'unsupported_kind')).toEqual([
      'exempt-music-tech-shaar-ruach', 'prereq-sub-0512-4362-0542-3243',
      'prereq-before-or-concurrent',
      'prereq-conditional-reserve-or-eligible-student',
    ]);
    expect(byClassification(csRules, 'unsupported_kind')).toEqual([
      'core-substitutes-elective-one-way', 'english-two-courses',
      'prereq-registration-policy',
    ]);
    expect(classifyDegreeRule(rule('cohort_restriction', ['a'], { cohort: 'x', semesters: [5] })))
      .toBe('evaluated');
    expect(classifyDegreeRule(rule('cohort_restriction', ['a'], { min_average: 85, mystery: 1 })))
      .toBe('evaluated_with_unmodeled_params');
    expect(classifyDegreeRule(rule('cohort_restriction', ['a'], {}))).toBe('malformed');
    expect(classifyDegreeRule(rule('cohort_restriction', [], { cohort: 'x' }))).toBe('malformed');
    expect(classifyDegreeRule(rule('annual', ['a'], { semesters: [5, 6] }))).toBe('evaluated');
    expect(classifyDegreeRule(rule('annual', ['a'], { semesters: [5, 7] }))).toBe('malformed');
    expect(classifyDegreeRule(rule('study_duration', [], { max_semesters: 8 }))).toBe('evaluated');
    expect(classifyDegreeRule(rule('study_duration', [], { semesters: 8, years: 4, nine_semester_programs: [] })))
      .toBe('evaluated_with_unmodeled_params');
    expect(classifyDegreeRule(rule('study_duration', [], { semesters: 8, years: 3 }))).toBe('malformed');
    expect(classifyDegreeRule(rule('load_limit', ['a', 'b'], { max_courses: 1, scope: 'degree' })))
      .toBe('evaluated');
    expect(classifyDegreeRule(rule('load_limit', ['a'], { max_courses: 1 }))).toBe('malformed');
    expect(classifyDegreeRule(rule('load_limit', [], { max_per_semester: 2 }))).toBe('malformed');
    expect(classifyDegreeRule(rule('load_limit', [], { max_per_semester: 2, course_level: 'graduate' })))
      .toBe('evaluated_with_unmodeled_params');
    // Registration-overlap bound (CS faculty regulations): a sound shape with
    // no listed courses, but the overlap params stay unmodeled (no lesson/exam
    // times in the context), so it can never pass and stays enforced_by=none.
    expect(classifyDegreeRule(rule('load_limit', [], {
      max_timetable_overlap_hours_without_approval: 1,
      exam_overlap_requires_approval: true,
    }))).toBe('evaluated_with_unmodeled_params');
    expect(classifyDegreeRule(rule('load_limit', [], {
      max_timetable_overlap_hours_without_approval: -1,
    }))).toBe('malformed');
    expect(validateDegreeRule(rule('future_rule', [])).valid).toBe(false);
    expect(validateDegreeRule(null).classification).toBe('malformed');
    expect(validateDegreeRule({ rule_id: '', kind: 'mutually_exclusive', course_ids: ['a', 'b'] }).valid)
      .toBe(false);
  });

  test('board carriage today: EE spec rules ride both boards, ME rules ride none', () => {
    // EE opted in via ui.validate_course_rules; its main board carries every
    // spec rule verbatim and the early board only early-window kinds.
    expect(eeSpec.ui.validate_course_rules).toBe(true);
    expect(eeMainBoard.metadata.degree_rules).toEqual(eeSpec.course_rules);
    // 11 of 21: placement-local kinds plus cohort-0512-4013, whose course
    // is placeable only in this window (semesters 2-3). The 10 absent
    // degree-wide/semester-5 rules are pinned with rationales in
    // tests/test_ee_rules_gates.py.
    expect(eeEarlyBoard.metadata.degree_rules).toHaveLength(11);
    expect(eeEarlyBoard.metadata.degree_rules.map(r => r.rule_id))
      .toContain('cohort-0512-4013');
    for (const rule of eeEarlyBoard.metadata.degree_rules) {
      expect(EARLY_WINDOW_DEGREE_RULE_KINDS as readonly string[]).toContain(rule.kind);
    }
    // ME has not opted in, so its two evaluated rules never reach the
    // planner. Flipping this is a behavior change and a product decision,
    // pinned here so it cannot happen by accident.
    expect((meSpec.ui as Record<string, unknown>).validate_course_rules).toBeUndefined();
    expect((meMainBoard.metadata as Record<string, unknown>).degree_rules).toBeUndefined();
  });

  test('planner severity matches the pre-schema planner_validate split for every kind and status', () => {
    // The legacy inline rule in planner_validate, kept here as the oracle:
    // fail + not distinct_categories => error; any other non-pass => warning.
    const legacy = (kind: string | undefined, status: string) =>
      status === 'fail' && kind !== 'distinct_categories' && kind !== 'selected_track_allocation' ? 'error'
        : status !== 'pass' ? 'warning' : null;
    const kinds: (string | undefined)[] = [...DEGREE_RULE_KINDS, undefined, 'future_rule'];
    for (const kind of kinds) {
      for (const status of ['pass', 'fail', 'needs_review'] as const) {
        expect(degreeRulePlannerSeverity(kind, status)).toBe(legacy(kind, status));
      }
    }
    // Completeness stays exactly the selection-minimum kind; annual span,
    // duration and load failures are placement errors, and none of the
    // degree-wide kinds rides an early-years window board.
    expect([...COMPLETENESS_DEGREE_RULE_KINDS]).toEqual(['distinct_categories', 'selected_track_allocation']);
    expect([...EARLY_WINDOW_DEGREE_RULE_KINDS])
      .toEqual(['mutually_exclusive', 'year_restriction', 'offering_window', 'cohort_restriction', 'same_semester']);
    for (const kind of ['annual', 'study_duration', 'load_limit', 'equivalent_to', 'cohort_restriction'] as const) {
      expect(EVALUATED_DEGREE_RULE_KINDS).toContain(kind);
      expect(isCompletenessDegreeRuleKind(kind)).toBe(false);
      expect(degreeRulePlannerSeverity(kind, 'fail')).toBe('error');
    }
  });

  test('evaluator enforcement is honest: only evaluated rules may claim it', () => {
    // Owner decision 2026-12-27 flipped EE's evaluated rules (minus the
    // board-enforced window) to enforced_by:'evaluator'. Every EE rule
    // claiming it must classify evaluated, and no other EE rule claims it.
    const claiming = eeRules.filter(r => r.enforced_by === 'evaluator');
    expect(claiming.map(r => r.rule_id).sort()).toEqual([
      'cohort-0512-4013', 'cohort-spring-0512-4162', 'core-four-distinct-tracks',
      'excl-0512-1820-0368-2161', 'excl-0512-4264-0368-3235',
      'excl-0512-4400-0512-4495', 'excl-0512-4402-0368-2162',
      'excl-0512-4506-0512-4507', 'excl-0512-4861-0512-4860',
      'labs-two-distinct-tracks',
      'year-0509-4010', 'year-0512-3000',
    ]);
    for (const rule of claiming) {
      expect(classifyDegreeRule(rule)).toBe('evaluated');
      expect(validateDegreeRule(rule).valid).toBe(true);
    }
    // Over-enforcement guard: compound, malformed and unsupported rules
    // claiming evaluator enforcement are invalid records.
    const compound = eeRules.find(r => r.rule_id === 'load-min-75pct-approval')!;
    expect(validateDegreeRule({ ...compound, enforced_by: 'evaluator' }).valid).toBe(false);
    const malformed = eeRules.find(r => r.rule_id === 'year-progression')!;
    expect(validateDegreeRule({ ...malformed, enforced_by: 'evaluator' }).valid).toBe(false);
    const unsupported = eeRules.find(r => r.rule_id === 'english-two-courses')!;
    expect(validateDegreeRule({ ...unsupported, enforced_by: 'evaluator' }).valid).toBe(false);
    // ME is untouched by the EE flip (owner decision: leave ME as is).
    expect(meRules.some(r => r.enforced_by === 'evaluator')).toBe(false);
  });
});
