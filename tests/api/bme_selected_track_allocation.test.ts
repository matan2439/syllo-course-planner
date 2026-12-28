/** Actual TAU BME 2026/27 draft data through shared rules and planner gate.
 * This verifies only the 4+4+2 requirement allocation, not live registration.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { evaluateDegreeRules, type DegreeRule } from '../../shared/planner/degree-rules';
import { classifyDegreeRule, degreeRulePlannerSeverity } from '../../shared/planner/degree-rule-schema';
import { buildConstraintModel } from '../../api/ai/planner_model';
import { degreeRuleResults, validateCandidate } from '../../api/ai/planner_validate';
import { emptyState } from '../../api/ai/planner_types';

const root = join(__dirname, '..', '..', 'data', 'degrees', 'tau', 'biomedical_engineering', '2027');
const spec = JSON.parse(readFileSync(join(root, 'spec.json'), 'utf8'));
const evidence = JSON.parse(readFileSync(join(root, 'evidence.json'), 'utf8'));
const rule: DegreeRule = spec.course_rules.find((r: DegreeRule) => r.rule_id === 'bme-two-track-core-selection');
const params = rule.params as {
  track_members: Record<string, string[]>;
  required_core_members: Record<string, string[]>;
  semester_hours_by_course: Record<string, number>;
};
const imaging = 'imaging_and_sensing', tissue = 'materials_and_tissue', bio = 'biomechanics';
const pair = [imaging, tissue];
const imsCore = params.required_core_members[imaging], tissueCore = params.required_core_members[tissue];
const validIds = [...imsCore, ...tissueCore, '0555-3110', '0555-4550', '0555-3140', '0555-4713'];
const SEMS = ['year_3_semester_a', 'year_3_semester_b', 'year_4_semester_a', 'year_4_semester_b'];
const evaluate = (ids: string[], tracks?: readonly string[], selectedRule: DegreeRule = rule) =>
  evaluateDegreeRules([selectedRule], { selectedDegreeTrackIds: tracks,
    placements: ids.map((courseId, i) => ({ courseId, semesterId: SEMS[i % 4] })) })[0];

const fixture = () => {
  const names: Record<string, string> = {};
  for (const item of evidence) if (item.kind === 'course_listing' && !item.cancelled) names[item.course_id] ??= item.raw_text;
  return {
    semesters: SEMS.map(semester_id => ({ semester_id, courses: [] })),
    metadata: {
      degree_rules: spec.course_rules,
      program_requirements_categories: { total_required_hours: spec.total_required_credits, categories: spec.categories },
      program_repository_courses: rule.course_ids.map(course_id => ({
        course_id, name_he: names[course_id], weekly_hours: params.semester_hours_by_course[course_id],
        category_id: 'bme_electives', prerequisites: [],
      })),
    },
  };
};
const state = (ids: readonly string[]) => {
  const s = emptyState(SEMS);
  ids.forEach((id, i) => s.semesters[SEMS[i % 4]].push(id));
  return s;
};

test('exact BME source rule classifies as supported but is still not release-enforced', () => {
  expect(rule.kind).toBe('selected_track_allocation');
  expect(rule.enforced_by).toBe('none');
  expect(classifyDegreeRule(rule)).toBe('evaluated');
  expect(degreeRulePlannerSeverity(rule.kind, 'fail')).toBe('warning');
  expect(spec.categories.map((c: { category_id: string }) => c.category_id)).toEqual(['bme_electives']);
  expect(spec.categories[0].min_courses).toBe(10);
  expect(spec.categories[0].min_credits).toBeNull();
  expect(rule.course_ids).toHaveLength(47);
});

test('an explicit imaging+tissue choice produces disjoint 4+4+2 witness, with unchosen track eligible as extras', () => {
  const result = evaluate(validIds, pair);
  expect(result.status).toBe('pass');
  const w = result.trackAllocation!;
  expect(w.selectedTrackIds).toEqual(pair);
  expect(w.assignedCourseIdsByTrack[imaging]).toHaveLength(4);
  expect(w.assignedCourseIdsByTrack[tissue]).toHaveLength(4);
  expect(w.assignedCourseIdsByTrack[imaging]).toEqual(expect.arrayContaining(imsCore));
  expect(w.assignedCourseIdsByTrack[tissue]).toEqual(expect.arrayContaining(tissueCore));
  expect(w.additionalElectiveIds).toEqual(expect.arrayContaining(['0555-3140', '0555-4713']));
  expect(w.totalSemesterHours).toBe(40);
  expect(new Set([...Object.values(w.assignedCourseIdsByTrack).flat(), ...w.additionalElectiveIds]).size).toBe(10);
  expect(evaluate([...validIds].reverse(), [...pair].reverse()).trackAllocation).toEqual(w);
});

test('explicit track choice is never inferred from courses, and cannot contain duplicates, extra tracks or unknown IDs', () => {
  expect(evaluate(validIds).status).toBe('needs_review');
  expect(evaluate(validIds, []).status).toBe('needs_review');
  for (const invalid of [[imaging], [imaging, imaging], [imaging, tissue, bio], [imaging, 'unknown']]) {
    expect(evaluate(validIds, invalid).status).toBe('fail');
  }
});

test('ten general shared courses without selected-track cores cannot pass', () => {
  const allCores = new Set(Object.values(params.required_core_members).flat());
  const common = Object.values(params.track_members)[0].filter(id =>
    Object.values(params.track_members).every(pool => pool.includes(id)) && !allCores.has(id)).slice(0, 10);
  expect(common).toHaveLength(10);
  expect(evaluate(common, pair).status).toBe('fail');
});

test('one shared fourth course cannot fill both tracks, even with ten unique elective courses', () => {
  const chosen = [...imsCore, ...tissueCore, '0555-2910', '0542-4224', '0542-4620', '0542-4722'];
  expect(new Set(chosen).size).toBe(10);
  for (const id of ['0542-4224', '0542-4620', '0542-4722']) {
    expect(params.track_members[imaging]).not.toContain(id);
    expect(params.track_members[tissue]).not.toContain(id);
  }
  expect(evaluate(chosen, pair).status).toBe('fail');
});

test('duplicate course occurrence cannot make ten unique and official 39 shas cannot satisfy 40', () => {
  expect(evaluate([...validIds.slice(0, 9), validIds[0]], pair).status).toBe('fail');
  expect(evaluate([...validIds.slice(0, -1), '0509-4010'], pair).status).toBe('fail');
});

test('the source contradiction for biomechanics is explicitly needs_review, not a false pass or invented fifth course', () => {
  const required = params.required_core_members[bio];
  const available = params.track_members[bio].filter(id => !required.includes(id));
  const max = required.reduce((n, id) => n + params.semester_hours_by_course[id], 0)
    + Math.max(...available.map(id => params.semester_hours_by_course[id]));
  expect(max).toBe(17);
  const result = evaluate([...new Set([...validIds, ...required, ...available])], [imaging, bio]);
  expect(result.status).toBe('needs_review');
  expect(result.explanation).toContain('17.5');
  expect(result.explanation).toContain('17 ש״ס');
  expect(result.trackAllocation).toBeUndefined();
});

test('actual model and candidate gate require an explicit selection; other degrees gain no default option', () => {
  const board = fixture(), plan = state(validIds);
  const open = buildConstraintModel(board, { wantedCourseIds: validIds });
  expect(open.selectedDegreeTrackIds).toBeUndefined();
  expect(degreeRuleResults(plan, open).find(r => r.rule_id === rule.rule_id)?.status).toBe('needs_review');
  expect(validateCandidate(plan, open).errors.some(e => e.includes(rule.rule_id))).toBe(true);
  const confirmed = buildConstraintModel(board, { selectedDegreeTrackIds: pair });
  expect(confirmed.categories.map(c => c.id)).toEqual(['bme_electives']);
  expect(confirmed.selectedDegreeTrackIds).toEqual(pair);
  expect(degreeRuleResults(plan, confirmed).find(r => r.rule_id === rule.rule_id)?.status).toBe('pass');
  const legacy = buildConstraintModel({ ...board, metadata: { ...board.metadata, degree_rules: [] } },
    { selectedDegreeTrackIds: pair });
  expect(legacy.selectedDegreeTrackIds).toBeUndefined();
});

test('unknown or malformed constraints fail closed, not a successful allocation', () => {
  for (const p of [{ ...rule.params, unexplained_override: true },
    { ...rule.params, semester_hours_by_course: {} }]) {
    expect(evaluate(validIds, pair, { ...rule, params: p }).status).toBe('needs_review');
  }
});
