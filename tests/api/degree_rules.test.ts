import {
  evaluateDegreeRules,
  type DegreeRule,
  type DegreeRuleContext,
} from '../../shared/planner/degree-rules';
import eeSpec from '../../data/degrees/tau/electrical_engineering/2027/spec.json';
import meSpec from '../../data/degrees/tau/mechanical_engineering/2027/spec.json';
import csSpec from '../../data/degrees/tau/computer_science/2027/spec.json';

const rule = (kind: string, course_ids: string[], params: Record<string, unknown> = {}): DegreeRule =>
  ({ rule_id: 'test-rule', kind, course_ids, params });
const evaluate = (r: DegreeRule, context: DegreeRuleContext = {}) => evaluateDegreeRules([r], context)[0];
const at = (courseId: string, semesterId: string | number) => ({ courseId, semesterId });
const core = rule('distinct_categories', ['shared', 'only-a', 'only-c', 'extra'], {
  min_courses: 3, min_distinct_categories: 3,
  category_members: { a: ['shared', 'only-a', 'extra'], b: ['shared'], c: ['only-c'] },
});

describe('generic degree rules', () => {
  test('returns ordered rule ids and Hebrew explanations without assuming unknown kinds pass', () => {
    const results = evaluateDegreeRules([
      { ...rule('future_rule', []), rule_id: 'future' },
      { ...rule('mutually_exclusive', ['a', 'b']), rule_id: 'exclusion' },
    ], {});
    expect(results.map(r => [r.rule_id, r.status])).toEqual([
      ['future', 'needs_review'], ['exclusion', 'pass'],
    ]);
    results.forEach(r => expect(r.explanation).toMatch(/[א-ת]/));
    expect(evaluateDegreeRules([], {})).toEqual([]);
  });

  test('matches overlapping categories by reassigning a shared course rather than greedily consuming it', () => {
    expect(evaluate(core, {
      placements: [at('shared', 5)], completedCourseIds: new Set(['only-a']), currentCourseIds: ['only-c'],
    }).status).toBe('pass');
  });

  test('one shared course cannot cover two tracks even when the total course minimum is met', () => {
    const overlap = rule('distinct_categories', ['shared', 'a1', 'a2'], {
      min_courses: 3, min_distinct_categories: 3,
      category_members: { a: ['a1', 'a2'], b: ['shared'], c: ['shared'] },
    });
    expect(evaluate(overlap, { completedCourseIds: ['shared', 'a1', 'a2'] }).status).toBe('fail');
  });

  test('deduplicates across placements and academic states and ignores courses outside rule scope', () => {
    expect(evaluate(core, {
      placements: [at('shared', 5), at('shared', 6), at('unknown', 7)],
      completedCourseIds: ['shared'], currentCourseIds: ['shared', ''],
    }).status).toBe('fail');
    expect(evaluate(core).status).toBe('fail');
    expect(evaluate(core, { completedCourseIds: ['unknown', ''] }).status).toBe('fail');
  });

  test('checks the course minimum independently of category coverage', () => {
    expect(evaluate({ ...core, params: { ...core.params, min_courses: 4 } }, {
      completedCourseIds: ['shared', 'only-a', 'only-c'],
    }).status).toBe('fail');
  });

  test.each([
    { min_courses: -1, min_distinct_categories: 1, category_members: { a: ['a'] } },
    { min_courses: 1, min_distinct_categories: 1.5, category_members: { a: ['a'] } },
    { min_courses: 1, min_distinct_categories: 1, category_members: { a: 'a' } },
    { min_courses: 1, min_distinct_categories: 1, category_members: {} },
  ])('keeps malformed category parameters unresolved: %j', params => {
    expect(evaluate(rule('distinct_categories', ['a'], params)).status).toBe('needs_review');
  });

  test('does not count mapped courses outside the declared course scope', () => {
    expect(evaluate(rule('distinct_categories', ['a'], {
      min_courses: 1, min_distinct_categories: 1, category_members: { x: ['unknown'] },
    }), { completedCourseIds: ['unknown'] }).status).toBe('needs_review');
  });

  test('does not certify a compound core rule with unmodeled params', () => {
    expect(evaluate({ ...core, params: { ...core.params, within_track_courses_min: 12 } }, {
      completedCourseIds: ['shared', 'only-a', 'only-c'],
    }).status).toBe('needs_review');
  });

  test('same-category alternative route is data: ordinary and third-course routes pass, short selections fail with the remedy', () => {
    const labs = rule('distinct_categories', ['a', 'b', 'c', 'd'], {
      min_courses: 2, min_distinct_categories: 2,
      category_members: { x: ['a', 'b', 'd'], y: ['c'] },
      same_track_requires_third_lab: true,
      third_lab_counts_toward_theory_credits: false,
    });
    // Ordinary route: the minimum from two distinct categories.
    expect(evaluate(labs, { completedCourseIds: ['a', 'c'] }).status).toBe('pass');
    // Same category only: incomplete, and the remedy is named.
    const sameTrack = evaluate(labs, { completedCourseIds: ['a', 'b'] });
    expect(sameTrack.status).toBe('fail');
    expect(sameTrack.explanation).toMatch(/קורס נוסף מקטגוריה אחרת/);
    // Prescribed alternative: same-category pair plus one from another
    // category passes this rule; theory-credit accounting for the extra
    // course is explicitly not certified.
    const third = evaluate(labs, { completedCourseIds: ['a', 'b', 'c'] });
    expect(third.status).toBe('pass');
    expect(third.explanation).toMatch(/אינה מאשרת שיוך נק"ז תאורטי/);
    // A third course from the same category still fails, as does a short
    // or empty selection — the same completeness semantics as core.
    expect(evaluate(labs, { completedCourseIds: ['a', 'b', 'd'] }).status).toBe('fail');
    expect(evaluate(labs, { completedCourseIds: ['a'] }).status).toBe('fail');
    expect(evaluate(labs).status).toBe('fail');
    // Unmodeled extra conditions still block pass; malformed flags review.
    expect(evaluate({ ...labs, params: { ...labs.params, requires_approval: true } }, {
      completedCourseIds: ['a', 'c'],
    }).status).toBe('needs_review');
    expect(evaluate({ ...labs, params: { ...labs.params, same_track_requires_third_lab: 'yes' } }, {
      completedCourseIds: ['a', 'c'],
    }).status).toBe('needs_review');
  });

  test('real EE labs rule: two tracks pass, same track fails, third lab in another track passes', () => {
    const labs = eeSpec.course_rules.find(r => r.rule_id === 'labs-two-distinct-tracks')!;
    // Owner decision 2026-12-27: evaluated EE rules are evaluator-enforced;
    // EE itself remains draft until its live gate passes.
    expect(labs.enforced_by).toBe('evaluator');
    const status = (ids: string[]) =>
      evaluateDegreeRules([labs], { completedCourseIds: ids })[0].status;
    expect(status(['0512-4490', '0512-4290'])).toBe('pass'); // computer_systems + signal_processing
    expect(status(['0512-4490', '0512-4491'])).toBe('fail'); // both computer_systems
    expect(status(['0512-4490', '0512-4491', '0512-4290'])).toBe('pass'); // + signal_processing
    expect(status([])).toBe('fail');
  });

  test('exclusions span completed, current, and planned courses, including external counterparts', () => {
    const exclusion = rule('mutually_exclusive', ['a', 'external']);
    expect(evaluate(exclusion, { completedCourseIds: ['a'], currentCourseIds: ['external'] }).status).toBe('fail');
    expect(evaluate(exclusion, { currentCourseIds: ['a'], placements: [at('external', 8)] }).status).toBe('fail');
    expect(evaluate(exclusion, {
      completedCourseIds: ['a'], currentCourseIds: ['a'], placements: [at('a', 7)],
    }).status).toBe('pass');
    expect(evaluate(exclusion, { completedCourseIds: ['unknown', ''] }).status).toBe('pass');
  });

  test.each([[], ['a'], ['a', 'a'], ['a', 'a', 'b'], ['']].map(ids => ({ ids })))('does not auto-pass incomplete or self-referential exclusions: $ids', ({ ids }) => {
    expect(evaluate(rule('mutually_exclusive', ids)).status).toBe('needs_review');
  });

  test('equivalent courses selected together fail; at most one passes', () => {
    const equiv = rule('equivalent_to', ['0542-1510', '0509-1510']);
    expect(evaluate(equiv).status).toBe('pass'); // Neither selected: nothing double-counted.
    expect(evaluate(equiv, { completedCourseIds: ['0542-1510'] }).status).toBe('pass');
    expect(evaluate(equiv, { currentCourseIds: ['0509-1510'] }).status).toBe('pass');
    expect(evaluate(equiv, { placements: [at('0542-1510', 1)] }).status).toBe('pass');
    // The same course reported under both numbers, in any state mix, fails.
    const both = evaluate(equiv, { completedCourseIds: ['0509-1510'], placements: [at('0542-1510', 1)] });
    expect(both.status).toBe('fail');
    expect(both.explanation).toMatch(/שקולים/);
    expect(evaluate(equiv, { currentCourseIds: ['0542-1510', '0509-1510'] }).status).toBe('fail');
    // A reported external counterpart counts toward the double selection,
    // exactly as with mutually_exclusive; alone it earns nothing and passes.
    expect(evaluate(equiv, {
      completedCourseIds: ['0542-1510'], exclusionCourseIds: ['0509-1510'],
    }).status).toBe('fail');
    expect(evaluate(equiv, { exclusionCourseIds: ['0509-1510'] }).status).toBe('pass');
    // The same number twice is one course, not two equivalents.
    expect(evaluate(equiv, {
      completedCourseIds: ['0542-1510'], currentCourseIds: ['0542-1510'],
      placements: [at('0542-1510', 1)],
    }).status).toBe('pass');
    // Unmodeled params block pass, never a definite double selection.
    const compound = rule('equivalent_to', ['a', 'b'], { requires: ['approval'] });
    expect(evaluate(compound, { completedCourseIds: ['a'] }).status).toBe('needs_review');
    expect(evaluate(compound, { completedCourseIds: ['a', 'b'] }).status).toBe('fail');
  });

  test.each([[], ['a'], ['a', 'a'], ['a', 'a', 'b'], ['']].map(ids => ({ ids })))('does not auto-pass incomplete or self-referential equivalences: $ids', ({ ids }) => {
    expect(evaluate(rule('equivalent_to', ids), { completedCourseIds: ['a', 'b'] }).status)
      .toBe('needs_review');
  });

  test('real ME equivalence rule: pass on empty/one, fail on both numbers', () => {
    const byId = (context: DegreeRuleContext = {}) =>
      Object.fromEntries(evaluateDegreeRules(meSpec.course_rules as never, context)
        .map(r => [r.rule_id, r.status]));
    // ME spec rules are not carried to its live board and enforced_by is
    // unchanged, so this reaches no live plan yet.
    expect(byId()['equiv-0542-1510-0509-1510']).toBe('pass');
    expect(byId({ completedCourseIds: ['0542-1510'] })['equiv-0542-1510-0509-1510']).toBe('pass');
    expect(byId({ completedCourseIds: ['0509-1510'], placements: [at('0542-1510', 1)] })
      ['equiv-0542-1510-0509-1510']).toBe('fail');
  });

  test.each([
    ['year_3_semester_b', 'fail'], ['year_4_semester_a', 'pass'], ['year_4_semester_b', 'pass'],
    [6, 'fail'], [7, 'pass'], [8, 'pass'], ['year_5_semester_a', 'fail'],
  ])('uses study-year ordinals for year restrictions: %s => %s', (semester, expected) => {
    expect(evaluate(rule('year_restriction', ['a'], { years: [4] }), {
      placements: [at('a', semester)],
    }).status).toBe(expected);
  });

  test.each([[2, 'fail'], [3, 'pass'], [8, 'pass']])('checks inclusive from_semester: %s => %s', (semester, expected) => {
    expect(evaluate(rule('year_restriction', ['a'], { from_semester: 3 }), {
      placements: [at('a', semester)],
    }).status).toBe(expected);
  });

  test.each([[1, 'fail'], [2, 'pass'], [3, 'pass'], [4, 'fail'], [6, 'fail']])('offering windows use full ordinals, not A/B parity: %s => %s', (semester, expected) => {
    expect(evaluate(rule('offering_window', ['a'], { semesters: [2, 3] }), {
      placements: [at('a', semester)],
    }).status).toBe(expected);
  });

  test('intersects timing conditions and checks every placement', () => {
    const r = rule('year_restriction', ['a', 'b'], { years: [2], from_semester: 4 });
    expect(evaluate(r, { placements: [at('a', 4), at('b', 3)] }).status).toBe('fail');
    expect(evaluate(r, { placements: [at('a', 4), at('unknown', 1)] }).status).toBe('pass');
    expect(evaluate(r, { placements: [at('a', 4), at('a', 1)] }).status).toBe('fail');
  });

  // Personal eligibility on a year rule (EE 0509-4010) is recognized like
  // cohort conditions: timing can fail, selected inside the window stays
  // needs_review naming the missing evidence, unselected passes. An
  // unrecognized extra condition still blocks pass the same way.
  test.each([
    ['min_average', 85], ['admission_interview', true], ['future_condition', true],
  ] as const)('eligibility %s never becomes a timing pass', (key, value) => {
    const r = rule('year_restriction', ['a'], { years: [4], [key]: value });
    expect(evaluate(r, { placements: [at('a', 7)] }).status).toBe('needs_review');
    expect(evaluate(r, { placements: [at('a', 6)] }).status).toBe('fail');
    if (key !== 'future_condition') {
      expect(evaluate(r).status).toBe('pass'); // Not selected: restriction does not apply.
    }
  });

  test('malformed eligibility params on a year rule stay needs_review', () => {
    const bad = rule('year_restriction', ['a'], { years: [4], min_average: true });
    expect(evaluate(bad, { placements: [at('a', 6)] }).status).toBe('needs_review');
    const badInterview = rule('year_restriction', ['a'], { years: [4], admission_interview: 'yes' });
    expect(evaluate(badInterview, { placements: [at('a', 7)] }).status).toBe('needs_review');
  });

  test('enforces the EE offering-window course cap without counting duplicate ids', () => {
    const r = rule('offering_window', ['a', 'b'], { semesters: [2, 3], max_courses: 1 });
    expect(evaluate(r, { placements: [at('a', 2), at('a', 3)] }).status).toBe('pass');
    expect(evaluate(r, { placements: [at('a', 2), at('b', 3)] }).status).toBe('fail');
  });

  test('missing or unrecognized timing evidence requires review; definite violations still fail', () => {
    const r = rule('year_restriction', ['a', 'b'], { years: [4] });
    expect(evaluate(r, { completedCourseIds: ['a'] }).status).toBe('needs_review');
    expect(evaluate(r, { currentCourseIds: ['a'] }).status).toBe('needs_review');
    expect(evaluate(r, { placements: [at('a', 'semester_a')] }).status).toBe('needs_review');
    expect(evaluate(r, { placements: [at('a', 0)] }).status).toBe('needs_review');
    expect(evaluate(r, { completedCourseIds: ['a'], placements: [at('b', 1)] }).status).toBe('fail');
    expect(evaluate(r).status).toBe('pass'); // Restriction does not require taking an optional course.
  });

  test.each([
    ['year_restriction', [], { years: [4] }],
    ['year_restriction', ['a'], { years: [] }],
    ['year_restriction', ['a'], { from_semester: '3' }],
    ['offering_window', ['a'], { semesters: [0] }],
    ['offering_window', ['a'], {}],
  ] as const)('malformed or global timing rule is unresolved: %s %j %j', (kind, ids, params) => {
    expect(evaluate(rule(kind, [...ids], params), { placements: [at('a', 4)] }).status).toBe('needs_review');
  });

  test('consumes actual EE spec rules without server imports or fabricated enforcement', () => {
    const results = evaluateDegreeRules(eeSpec.course_rules, { placements: [at('0509-4010', 7)] });
    const byId = Object.fromEntries(results.map(r => [r.rule_id, r.status]));
    expect(results).toHaveLength(eeSpec.course_rules.length);
    expect(byId['core-four-distinct-tracks']).toBe('fail');
    expect(byId['labs-two-distinct-tracks']).toBe('fail'); // No labs selected yet: completeness, like core.
    expect(byId['excl-0512-4506-0512-4507']).toBe('pass'); // Neither overlap course selected.
    expect(byId['year-0509-4010']).toBe('needs_review');
    expect(byId['english-two-courses']).toBe('needs_review');
  });

  // --- annual / study_duration / load_limit (generic extraction #3) ---

  test('annual course must occupy its whole consecutive span together', () => {
    const annual = rule('annual', ['a'], { semesters: [5, 6] });
    expect(evaluate(annual).status).toBe('pass'); // Not selected: no requirement to take it.
    expect(evaluate(annual, { placements: [at('a', 5), at('a', 6)] }).status).toBe('pass');
    expect(evaluate(annual, {
      placements: [at('a', 'year_3_semester_a'), at('a', 'year_3_semester_b')],
    }).status).toBe('pass');
    expect(evaluate(annual, { placements: [at('a', 5)] }).status).toBe('fail'); // Partial span.
    expect(evaluate(annual, { placements: [at('a', 6)] }).status).toBe('fail');
    expect(evaluate(annual, { placements: [at('a', 5), at('a', 6), at('a', 7)] }).status).toBe('fail');
    expect(evaluate(annual, { placements: [at('a', 7), at('a', 8)] }).status).toBe('fail');
    // Missing timing evidence is advisory, never an invented pass or fail.
    expect(evaluate(annual, { completedCourseIds: ['a'] }).status).toBe('needs_review');
    expect(evaluate(annual, { currentCourseIds: ['a'] }).status).toBe('needs_review');
    expect(evaluate(annual, { placements: [at('a', 5), at('a', 'semester_b')] }).status)
      .toBe('needs_review');
    // Unmodeled conditions block pass, never a definite violation.
    const compound = rule('annual', ['a'], { semesters: [5, 6], final_exam_semester: 6 });
    expect(evaluate(compound, { placements: [at('a', 5), at('a', 6)] }).status).toBe('needs_review');
    expect(evaluate(compound, { placements: [at('a', 5)] }).status).toBe('fail');
  });

  test.each([
    [[], { semesters: [5, 6] }],
    [['a', 'a'], { semesters: [5, 6] }],
    [['a'], {}],
    [['a'], { semesters: [5] }],
    [['a'], { semesters: [5, 7] }],
    [['a'], { semesters: [5, 5] }],
    [['a'], { semesters: '5,6' }],
  ] as const)('malformed annual rule is unresolved: %j %j', (ids, params) => {
    expect(evaluate(rule('annual', [...ids], params), {
      placements: [at('a', 5), at('a', 6)],
    }).status).toBe('needs_review');
  });

  test('study_duration hard cap fails, nominal duration is advisory only', () => {
    const hard = rule('study_duration', [], { max_semesters: 8 });
    expect(evaluate(hard).status).toBe('pass');
    expect(evaluate(hard, { placements: [at('a', 8), at('b', 1)] }).status).toBe('pass');
    expect(evaluate(hard, { placements: [at('a', 9)] }).status).toBe('fail');
    expect(evaluate(hard, { completedCourseIds: ['a'] }).status).toBe('needs_review');
    const nominal = rule('study_duration', [], { semesters: 8, years: 4 });
    expect(evaluate(nominal, { placements: [at('a', 8)] }).status).toBe('pass');
    // Beyond nominal may be an approved extension: advisory, not a failure.
    expect(evaluate(nominal, { placements: [at('a', 9)] }).status).toBe('needs_review');
    expect(evaluate(rule('study_duration', [], { years: 4 }), {
      placements: [at('a', 9)],
    }).status).toBe('needs_review');
    // Extension-only and inconsistent rules cannot be certified.
    expect(evaluate(rule('study_duration', [], {
      extension_years: 1, approval: 'teaching committee',
    }), { placements: [at('a', 9)] }).status).toBe('needs_review');
    expect(evaluate(rule('study_duration', [], { semesters: 8, years: 3 }), {
      placements: [at('a', 1)],
    }).status).toBe('needs_review');
    expect(evaluate(rule('study_duration', [], {}), {
      placements: [at('a', 1)],
    }).status).toBe('needs_review');
    // Scoped to listed courses when course_ids is non-empty.
    const scoped = rule('study_duration', ['a'], { max_semesters: 8 });
    expect(evaluate(scoped, { placements: [at('b', 9)] }).status).toBe('pass');
    expect(evaluate(scoped, { placements: [at('a', 9)] }).status).toBe('fail');
  });

  test('load_limit caps count over the degree or per semester', () => {
    const degreeCap = rule('load_limit', ['a', 'b', 'c'], { max_courses: 1, scope: 'degree' });
    expect(evaluate(degreeCap).status).toBe('pass');
    expect(evaluate(degreeCap, { completedCourseIds: ['a'] }).status).toBe('pass');
    expect(evaluate(degreeCap, { completedCourseIds: ['a'], placements: [at('b', 5)] }).status)
      .toBe('fail');
    expect(evaluate(degreeCap, { placements: [at('a', 5), at('a', 6)] }).status).toBe('pass');
    const semesterCap = rule('load_limit', ['a', 'b', 'c'], { max_per_semester: 2 });
    expect(evaluate(semesterCap, {
      placements: [at('a', 5), at('b', 5), at('c', 6)],
    }).status).toBe('pass');
    expect(evaluate(semesterCap, {
      placements: [at('a', 5), at('b', 5), at('c', 5)],
    }).status).toBe('fail');
    expect(evaluate(rule('load_limit', ['a', 'b'], { max_courses: 1, scope: 'semester' }), {
      placements: [at('a', 5), at('b', 5)],
    }).status).toBe('fail');
    // Selected without a semester cannot be assigned to one: advisory.
    expect(evaluate(semesterCap, { completedCourseIds: ['a'] }).status).toBe('needs_review');
    // Minimum load fraction needs a baseline and approvals: never invented.
    expect(evaluate(rule('load_limit', [], {
      min_load_fraction_without_approval: 0.75,
    }), { placements: [at('a', 5)] }).status).toBe('needs_review');
    // A cap over an unidentified course set (graduate level) is advisory,
    // and never silently counts every placed course.
    expect(evaluate(rule('load_limit', [], {
      max_per_semester: 2, course_level: 'graduate', requires: ['approval'],
    }), { placements: [at('a', 5), at('b', 5), at('c', 5)] }).status).toBe('needs_review');
  });

  test.each([
    [[], {}],
    [['a'], { max_courses: 1 }],
    [['a'], { max_courses: 1, scope: 'year' }],
    [['a'], { scope: 'degree' }],
    [['a'], { max_per_semester: -1 }],
    [[], { max_per_semester: 2 }],
    [[], { min_load_fraction_without_approval: 1.5 }],
    [['a', 'a'], { max_courses: 1, scope: 'degree' }],
  ] as const)('malformed load_limit rule is unresolved: %j %j', (ids, params) => {
    expect(evaluate(rule('load_limit', [...ids], params), {
      placements: [at('a', 5)],
    }).status).toBe('needs_review');
  });

  test('real ME/EE/CS annual, duration and load rules keep their pre-extraction statuses', () => {
    // ME is live but its spec rules are not carried to its board, so nothing
    // here reaches a live plan; EE/CS are draft. The statuses below pin that
    // wiring these branches does not newly block or warn: every EE/CS rule of
    // these kinds stays needs_review on an empty or compliant plan (exactly
    // the old unsupported_kind outcome), and the one definite violation the
    // evaluator can now see (CS מרחיבי דעת cap, draft and not on any board)
    // is the recorded rule itself.
    const byId = (spec: { course_rules: readonly DegreeRule[] }, context: DegreeRuleContext = {}) =>
      Object.fromEntries(evaluateDegreeRules(spec.course_rules, context)
        .map(r => [r.rule_id, r.status]));
    const me = byId(meSpec as never);
    expect(me['annual-0542-3792']).toBe('pass'); // Not selected; board-enforced span.
    expect(byId(meSpec as never, {
      placements: [at('0542-3792', 5), at('0542-3792', 6)],
    })['annual-0542-3792']).toBe('pass');
    expect(byId(meSpec as never, {
      placements: [at('0542-3792', 5)],
    })['annual-0542-3792']).toBe('fail');
    for (const id of ['duration-8-semesters', 'duration-extension',
      'load-min-75pct-approval', 'graduate-courses-max-2-per-semester']) {
      expect(me[id]).toBe('needs_review');
    }
    const ee = byId(eeSpec as never, { placements: [at('0512-3000', 8)] });
    for (const id of ['duration-8-semesters', 'duration-extension',
      'load-min-75pct-approval', 'graduate-courses-max-2-per-semester']) {
      expect(ee[id]).toBe('needs_review');
    }
    // Even beyond the nominal 8 semesters EE duration stays advisory:
    // an approved extension may cover it.
    expect(byId(eeSpec as never, { placements: [at('0512-3000', 9)] })['duration-8-semesters'])
      .toBe('needs_review');
    // CS evaluator-enforced rules (2026-12-27): the מרחיבי דעת cap is a
    // degree-scope load_limit as data (the group label lives in the note,
    // not an unmodeled param), and both overlap pairs are mutually_exclusive.
    expect(byId(csSpec as never)['merhivei-daat-max-one']).toBe('pass');
    expect(byId(csSpec as never, { completedCourseIds: ['0368-3092'] })['merhivei-daat-max-one'])
      .toBe('pass');
    expect(byId(csSpec as never, {
      completedCourseIds: ['0368-3092', '0368-3123'],
    })['merhivei-daat-max-one']).toBe('fail');
    expect(byId(csSpec as never, {
      completedCourseIds: ['0368-3273', '0365-2304'],
    })['excl-0368-3273-0365-2304']).toBe('fail');
    expect(byId(csSpec as never, {
      completedCourseIds: ['0368-3273'],
    })['excl-0368-3273-0365-2304']).toBe('pass');
    expect(byId(csSpec as never, {
      placements: [at('0368-3095', 5)], completedCourseIds: ['0368-3079'],
    })['excl-0368-3095-0368-3079']).toBe('fail');
    // The waived rules never fabricate a pass. (annual-0368-3569 is the
    // exception that proves the shape: unselected it passes like any annual
    // rule, but a single-semester board placement cannot certify its span,
    // so it stays enforced_by=none under the waiver.)
    const cs = byId(csSpec as never);
    for (const id of ['core-substitutes-elective-one-way', 'english-two-courses',
      'year-two-gate', 'registration-overlap-approval',
      'prereq-registration-policy']) {
      expect(cs[id]).toBe('needs_review');
    }
    expect(cs['annual-0368-3569']).toBe('pass');
    // A single-semester placement (the only shape the board carries) fails
    // the annual span check outright -- exactly why it is not claimed as
    // evaluator-enforced.
    expect(byId(csSpec as never, {
      placements: [at('0368-3569', 5)],
    })['annual-0368-3569']).toBe('fail');
    // Registration/admission cohort rules: unselected passes, selected
    // needs review naming the unverifiable registration evidence.
    for (const id of ['admission-0368-3245-interview',
      'registration-0368-4178-lecturer-approval',
      'cohort-0368-3569-research-track']) {
      expect(cs[id]).toBe('pass');
    }
    const csSelected = byId(csSpec as never, {
      placements: [at('0368-3245', 5), at('0368-4178', 5), at('0368-3569', 5)],
    });
    for (const id of ['admission-0368-3245-interview',
      'registration-0368-4178-lecturer-approval',
      'cohort-0368-3569-research-track']) {
      expect(csSelected[id]).toBe('needs_review');
    }
  });

  // --- cohort_restriction / language_requirement ---
  test('cohort course unselected passes; selected needs review naming missing evidence', () => {
    const spring = rule('cohort_restriction', ['0512-4162'], { cohort: 'spring_intake', semesters: [5] });
    expect(evaluate(spring).status).toBe('pass');
    const placed = evaluate(spring, { placements: [at('0512-4162', 5)] });
    expect(placed.status).toBe('needs_review');
    expect(placed.explanation).toContain('spring_intake');
    // Completed/current without a semester: window and cohort both unverified.
    const completed = evaluate(spring, { completedCourseIds: ['0512-4162'] });
    expect(completed.status).toBe('needs_review');
    expect(completed.explanation).toContain('סמסטר לימודים מזוהה');
    // Unknown params block the unselected pass, never invent a condition.
    expect(evaluate(rule('cohort_restriction', ['a'], { cohort: 'x', mystery: 1 })).status)
      .toBe('needs_review');
  });

  test('cohort placement outside the explicit window fails definitely', () => {
    const spring = rule('cohort_restriction', ['0512-4162'], { cohort: 'spring_intake', semesters: [5] });
    expect(evaluate(spring, { placements: [at('0512-4162', 6)] }).status).toBe('fail');
    const excellence = rule('cohort_restriction', ['0542-4011', '0542-4012'],
      { cohort: 'excellence', years: [2, 3] });
    expect(evaluate(excellence, { placements: [at('0542-4011', 'year_3_semester_a')] }).status)
      .toBe('needs_review'); // In window; excellence membership unverified.
    expect(evaluate(excellence, { placements: [at('0542-4012', 'year_4_semester_a')] }).status)
      .toBe('fail');
    // A definite window violation fails even with unknown extra params.
    expect(evaluate(rule('cohort_restriction', ['a'], { semesters: [5], mystery: 1 }),
      { placements: [at('a', 6)] }).status).toBe('fail');
    // Window-only rule, placed inside it: fully evidenced, passes.
    expect(evaluate(rule('cohort_restriction', ['a'], { semesters: [5] }),
      { placements: [at('a', 5)] }).status).toBe('pass');
  });

  test('cohort personal conditions are named exactly, never certified', () => {
    const bidding = rule('cohort_restriction', ['0512-4013'], {
      min_average: 85, completed_recommended_plan: true,
      program: 'electrical_engineering', registration: 'bidding',
    });
    expect(evaluate(bidding).status).toBe('pass'); // Not taken: restriction does not apply.
    const selected = evaluate(bidding, { placements: [at('0512-4013', 3)] });
    expect(selected.status).toBe('needs_review');
    for (const fragment of ['85', 'התוכנית המומלצת', 'electrical_engineering', 'bidding']) {
      expect(selected.explanation).toContain(fragment);
    }
  });

  test.each([
    [[], { cohort: 'x' }],
    [['a', 'a'], { cohort: 'x' }],
    [['a'], {}],
    [['a'], { semesters: [] }],
    [['a'], { years: [0] }],
    [['a'], { min_average: '85' }],
    [['a'], { completed_recommended_plan: false }],
    [['a'], { cohort: '' }],
  ] as const)('malformed cohort rule is unresolved: %j %j', (ids, params) => {
    expect(evaluate(rule('cohort_restriction', [...ids], params)).status).toBe('needs_review');
    expect(evaluate(rule('cohort_restriction', [...ids], params),
      { placements: [at('a', 5)] }).status).toBe('needs_review');
  });

  test('language requirement always needs review with a structured explanation', () => {
    const english = rule('language_requirement', [], { language: 'en', min_courses: 2 });
    for (const context of [{}, { completedCourseIds: ['a', 'b'] },
      { placements: [at('a', 5), at('b', 6)] }]) {
      const result = evaluate(english, context);
      expect(result.status).toBe('needs_review');
      expect(result.explanation).toContain('2');
      expect(result.explanation).toContain('אנגלית');
      expect(result.explanation).toContain('אין נתון שפת הוראה');
      expect(result.explanation).not.toContain('אינו נתמך');
    }
    const applies = evaluate(rule('language_requirement', [],
      { language: 'en', min_courses: 2, applies_to: 'students who began from X' }));
    expect(applies.explanation).toContain('students who began from X');
    // Malformed shape: still needs_review, with a shape reason.
    for (const params of [{}, { min_courses: 2 }, { language: 'en' },
      { language: 'en', min_courses: 0 }, { language: '', min_courses: 2 }]) {
      const result = evaluate(rule('language_requirement', [], params));
      expect(result.status).toBe('needs_review');
      expect(result.explanation).toContain('אינו מגדיר שפה');
    }
  });

  test('real EE/ME/CS cohort and language rules keep honest statuses', () => {
    const byId = (spec: { course_rules: readonly DegreeRule[] }, context: DegreeRuleContext = {}) =>
      Object.fromEntries(evaluateDegreeRules(spec.course_rules, context)
        .map(r => [r.rule_id, r.status]));
    // EE is draft; its cohort/language rules ride the board but stay
    // needs_review when selected, exactly the old unsupported outcome —
    // only the explanation is now precise. Unselected cohort rules pass.
    expect(byId(eeSpec as never)['cohort-spring-0512-4162']).toBe('pass');
    expect(byId(eeSpec as never, { placements: [at('0512-4162', 5)] })['cohort-spring-0512-4162'])
      .toBe('needs_review');
    expect(byId(eeSpec as never, { placements: [at('0512-4162', 6)] })['cohort-spring-0512-4162'])
      .toBe('fail');
    expect(byId(eeSpec as never, { placements: [at('0512-4013', 3)] })['cohort-0512-4013'])
      .toBe('needs_review');
    expect(byId(eeSpec as never)['english-two-courses']).toBe('needs_review');
    // ME rules are not carried to its board; CS is draft with no board.
    expect(byId(meSpec as never)['cohort-excellence-0542-4011-0542-4012']).toBe('pass');
    expect(byId(meSpec as never, { placements: [at('0542-4011', 7)] })
      ['cohort-excellence-0542-4011-0542-4012']).toBe('fail'); // Year 4, outside years 2-3.
    expect(byId(csSpec as never)['english-two-courses']).toBe('needs_review');
  });

  // --- prerequisite_substitute / general_requirement_exemption /
  // prerequisite_policy: explanatory only, like language_requirement ---
  test('prerequisite substitute explains both recorded shapes, never certifies', () => {
    const courseForm = rule('prerequisite_substitute', ['0512-4362', '0542-3243'],
      { course: '0512-4362', accepted_prerequisite: '0542-3243' });
    // Even with the substitute completed before the course, recognition
    // itself is unmodeled: no fabricated pass.
    for (const context of [{}, { completedCourseIds: ['0542-3243', '0512-4362'] },
      { placements: [at('0542-3243', 3), at('0512-4362', 5)] }]) {
      const result = evaluate(courseForm, context);
      expect(result.status).toBe('needs_review');
      expect(result.explanation).toContain('0542-3243');
      expect(result.explanation).toContain('0512-4362');
      expect(result.explanation).toContain('אין מודל');
      expect(result.explanation).not.toContain('אינו נתמך');
    }
    const categoryForm = rule('prerequisite_substitute', ['0368-3030'], {
      from_category: 'cs_core', to_category: 'cs_elective', one_way: true,
      reverse_allowed: false, also_completes_total_from: ['cs_elective', 'cs_core'],
    });
    const category = evaluate(categoryForm, { placements: [at('0368-3030', 5)] });
    expect(category.status).toBe('needs_review');
    for (const fragment of ['cs_core', 'cs_elective', 'בכיוון אחד בלבד',
      'הכיוון ההפוך אינו מותר', 'מכסת ש"ס']) {
      expect(category.explanation).toContain(fragment);
    }
    // Malformed shapes: needs_review with a shape reason, never a pass.
    for (const [ids, params] of [
      [[], {}],
      [['a', 'b'], {}],
      [['a', 'a'], { course: 'a', accepted_prerequisite: 'a' }],
      [['a', 'b'], { course: 'a' }],
      [['a', 'b'], { course: 'a', accepted_prerequisite: 'c' }],
      [['a'], { from_category: 'x', to_category: 'x' }],
      [['a'], { from_category: 'x', to_category: 'y', one_way: 'yes' }],
      [['a'], { from_category: 'x', to_category: 'y', also_completes_total_from: [] }],
      // Both shapes in one rule is ambiguous, not two substitutions.
      [['a', 'b'], { course: 'a', accepted_prerequisite: 'b', from_category: 'x', to_category: 'y' }],
    ] as const) {
      const result = evaluate(rule('prerequisite_substitute', [...ids], params));
      expect(result.status).toBe('needs_review');
      expect(result.explanation).toContain('אינו מגדיר תחליף תקין');
    }
    // Unknown params are named, not silently dropped.
    expect(evaluate(rule('prerequisite_substitute', ['a', 'b'],
      { course: 'a', accepted_prerequisite: 'b', mystery: 1 })).explanation)
      .toContain('mystery');
  });

  test('general requirement exemption explains itself, never grants the exemption', () => {
    const exemption = rule('general_requirement_exemption', [],
      { program: 'music_tech', requirement: 'general_requirement' });
    for (const context of [{}, { completedCourseIds: ['a'] },
      { placements: [at('a', 5)] }]) {
      const result = evaluate(exemption, context);
      expect(result.status).toBe('needs_review');
      expect(result.explanation).toContain('music_tech');
      expect(result.explanation).toContain('שאר רוח');
      expect(result.explanation).toContain('אין נתון שיוך');
      expect(result.explanation).not.toContain('אינו נתמך');
    }
    for (const params of [{}, { program: 'music_tech' },
      { requirement: 'general_requirement' }, { program: '', requirement: 'x' }]) {
      const result = evaluate(rule('general_requirement_exemption', [], params));
      expect(result.status).toBe('needs_review');
      expect(result.explanation).toContain('אינו מגדיר תוכנית ודרישה');
    }
  });

  test('prerequisite policy explains both recorded shapes, never certifies', () => {
    const concurrent = rule('prerequisite_policy', [], {
      prerequisite_may_be_concurrent: true,
      satisfied_by: 'attending the prerequisite course and being eligible for its exam',
    });
    for (const context of [{}, { placements: [at('a', 5), at('b', 5)] }]) {
      const result = evaluate(concurrent, context);
      expect(result.status).toBe('needs_review');
      expect(result.explanation).toContain('במקביל');
      expect(result.explanation).toContain(
        'attending the prerequisite course and being eligible for its exam');
      expect(result.explanation).toContain('זכאות לבחינה');
      expect(result.explanation).not.toContain('אינו נתמך');
    }
    const conditional = rule('prerequisite_policy', [], {
      applies_to: ['active reserve duty', 'pregnancy/parenthood-eligible student'],
      rule: 'may take the advanced course (course and exam) conditionally until the prerequisite course obligations are completed',
    });
    const result = evaluate(conditional);
    expect(result.status).toBe('needs_review');
    for (const fragment of ['active reserve duty',
      'pregnancy/parenthood-eligible student', 'conditionally',
      'סטטוס התלמיד', 'אישור לימוד מותנה']) {
      expect(result.explanation).toContain(fragment);
    }
    for (const params of [{}, { prerequisite_may_be_concurrent: 'yes' },
      { satisfied_by: '' }, { applies_to: 'active reserve duty' },
      { applies_to: [] }, { rule: '' }]) {
      const malformed = evaluate(rule('prerequisite_policy', [], params));
      expect(malformed.status).toBe('needs_review');
      expect(malformed.explanation).toContain('אינו מגדיר מדיניות תקינה');
    }
  });

  test('real ME/EE/CS explanatory rules keep needs_review with precise explanations', () => {
    const results = (spec: { course_rules: readonly DegreeRule[] },
      context: DegreeRuleContext = {}) =>
      Object.fromEntries(evaluateDegreeRules(spec.course_rules, context)
        .map(r => [r.rule_id, r]));
    // ME rules are not carried to its board; CS is draft with no board; EE
    // is draft and its policy rules ride the board. All stay needs_review
    // in every context — only the explanation is now precise.
    const me = results(meSpec as never, {
      placements: [at('0542-3243', 3), at('0512-4362', 5)],
    });
    expect(me['prereq-sub-0512-4362-0542-3243'].status).toBe('needs_review');
    expect(me['prereq-sub-0512-4362-0542-3243'].explanation).toContain('0542-3243');
    expect(me['exempt-music-tech-shaar-ruach'].status).toBe('needs_review');
    expect(me['exempt-music-tech-shaar-ruach'].explanation).toContain('music_tech');
    for (const spec of [meSpec, eeSpec] as never[]) {
      const byId = results(spec);
      expect(byId['prereq-before-or-concurrent'].status).toBe('needs_review');
      expect(byId['prereq-before-or-concurrent'].explanation).toContain('במקביל');
      expect(byId['prereq-conditional-reserve-or-eligible-student'].status)
        .toBe('needs_review');
      expect(byId['prereq-conditional-reserve-or-eligible-student'].explanation)
        .toContain('active reserve duty');
    }
    const cs = results(csSpec as never, { placements: [at('0368-3030', 5)] });
    expect(cs['core-substitutes-elective-one-way'].status).toBe('needs_review');
    expect(cs['core-substitutes-elective-one-way'].explanation).toContain('cs_core');
    expect(cs['core-substitutes-elective-one-way'].explanation)
      .toContain('הכיוון ההפוך אינו מותר');
    for (const result of [...Object.values(me), ...Object.values(cs)]) {
      expect(result.explanation).not.toContain('אינו נתמך בהערכה האוטומטית');
    }
  });
});
