import { readFileSync } from 'node:fs';
import { recomputeRequirements } from '../../api/ai/requirements_recompute';
import { buildConstraintModel } from '../../api/ai/planner_model';
import { evaluateDegreeRules } from '../../shared/planner/degree-rules';
import { validateCandidate } from '../../api/ai/planner_validate';
import { emptyState } from '../../api/ai/planner_types';
const f = JSON.parse(readFileSync('tests/fixtures/ee_entrepreneurship_membership_review.json','utf8'));
const cats = f.metadata.program_requirements_categories.categories;
const courses = f.metadata.program_repository_courses;
const memberships = new Map<string,string[]>();
for (const cat of cats) for (const c of cat.course_ids) memberships.set(c,[...(memberships.get(c)??[]),cat.category_id]);
test('actual emitter has one identity per course, separate membership-only views and no false allocation',()=>{
  expect(courses).toHaveLength(102);
  expect(new Set(courses.map((c:any)=>c.course_id)).size).toBe(102);
  const overlaps = [...memberships].filter(([,v])=>v.length>1);
  expect(overlaps).toHaveLength(27);
  expect(cats.filter((c:any)=>c.group).every((c:any)=>c.membership_view_only)).toBe(true);
  const [id,views]=overlaps[0];
  const hours=courses.find((c:any)=>c.course_id===id).weekly_hours;
  const r=recomputeRequirements(f,[{semesterId:'year_3_semester_a',courseIds:[id,id]}],Object.fromEntries(views.map(v=>[v,10])))!;
  expect(r.valid).toBe(false);
  expect(r.planned_hours).toBe(hours);
  expect(r.category_results.filter(c=>views.includes(c.category_id)).every(c=>c.membership_view_only&&c.needs_review&&!c.satisfied&&c.selected_count===1)).toBe(true);
  expect(r.group_results!.find(g=>g.group==='track')!.selected_count).toBe(1);
  const model=buildConstraintModel(f,{programId:'electrical_engineering_entrepreneurship_2027',priorHours:200});
  expect(model.categories.filter(c=>c.id.startsWith('track_')||c.id.startsWith('lab_'))).toHaveLength(0);
  expect(validateCandidate(emptyState(model.knownSemesterIds),model).valid).toBe(false);
});
test('existing exact lab matcher rejects duplicate and same-track courses, accepts two distinct lab tracks only',()=>{
 const rule=f.metadata.degree_rules.find((r:any)=>r.rule_id==='two-distinct-advanced-labs');
 const result=(ids:string[])=>evaluateDegreeRules([rule],{placements:ids.map(courseId=>({courseId,semesterId:'year_4_semester_a'})),completedCourseIds:new Set()})[0].status;
 expect(result(['0512-4290','0512-4290'])).toBe('fail');
 expect(result(['0512-4490','0512-4491'])).toBe('fail');
 // 4291 is officially listed under lab_32 and lab_46; 4290 and 4291 are separate identities.
 expect(result(['0512-4290','0512-4291'])).toBe('pass');
 expect(result(['0512-4290','0512-4490'])).toBe('pass');
 expect(courses.some((c:any)=>c.course_id==='0555-4551')).toBe(false);
});
