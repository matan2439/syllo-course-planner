import {readFileSync} from 'node:fs';
import {boardResponseToModel} from '../../shared/planner/adapters';
import {buildConstraintModel} from '../../api/ai/planner_model';
import {validateCandidate} from '../../api/ai/planner_validate';
import {emptyState} from '../../api/ai/planner_types';
import {recomputeRequirements} from '../../api/ai/requirements_recompute';
const f=JSON.parse(readFileSync('tests/fixtures/materials_local_preview.json','utf8'));
test('real isolated Materials preview is not certified in either window; no mandatory course lost',()=>{
 const ids=new Set<string>();
 for(const [name,raw] of Object.entries(f) as [string,any][]){
  const view=boardResponseToModel(raw);
  expect(view.requirementsValidation).toMatchObject({valid:false,degreeAmountReview:{status:'needs_review',
    reported_degree_semester_hours:null,reported_degree_semester_hours_range:[178,179],
    reported_mandatory_semester_hours:161,reported_mandatory_weighted_credits:156.5,
    listed_mandatory_semester_hours:155,listed_mandatory_weighted_credits:151.5,degree_weighted_credit_quota:null}});
  const m=buildConstraintModel(raw,{programId:'materials_engineering_2027',priorHours:1000});
  for(const c of view.semesters.flatMap(s=>s.courses))if(c.isMandatory)ids.add(c.courseId);
  expect(validateCandidate(emptyState(m.knownSemesterIds),m)).toMatchObject({valid:false,complete:false,degreeMet:false});
  const r=recomputeRequirements(raw,raw.semesters.map((s:any)=>({semesterId:s.semester_id,courseIds:s.courses.map((c:any)=>c.course_id)})),{},[],[],{allowExplicitNoCoreMinimum:true});
  expect(r).toMatchObject({valid:false,degree_amount_review:{status:'needs_review'}});
  if(name==='late'){
   for(const id of ['0581-4122','0581-4123'])expect(m.profiles.get(id)).toMatchObject({is_mandatory:true,excluded:true,offered_in_year:false,hours:5});
   for(const id of ['0581-4117','0581-4118'])expect(m.profiles.has(id)).toBe(false);
   const labs=['0581-3132','0581-3134'];
   for(const id of labs)expect(m.profiles.get(id)?.effective_allowed_semesters).toEqual(['year_4_semester_a']);
   const state=emptyState(m.knownSemesterIds);state.semesters['year_4_semester_a']=labs;
   expect(validateCandidate(state,m).errors.some(e=>e.includes('advanced-lab-mutual-exclusion'))).toBe(true);
  }
 }
 expect(ids.size).toBe(40);
});

test('a fabricated exact or reversed-range quota cannot be certified',()=>{
 for(const patch of [{reported_degree_semester_hours:178},{reported_degree_semester_hours_range:[179,178]},{degree_weighted_credit_quota:178}]){
  const raw=JSON.parse(JSON.stringify(f.late));
  Object.assign(raw.metadata.program_requirements_categories.degree_amount_review,patch);
  Object.assign(raw.metadata.program_requirements_validation.degree_amount_review,patch);
  const model=buildConstraintModel(raw,{programId:'materials_engineering_2027',priorHours:1000});
  expect(model.degreeAmountReview).toEqual({status:'needs_review',source_data_invalid:true});
  expect(validateCandidate(emptyState(model.knownSemesterIds),model).degreeMet).toBe(false);
 }
});
