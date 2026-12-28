/** Actual artifact from the detached offline builder, no runtime/provider calls. */
import { readFileSync } from 'fs';
import { join } from 'path';
import { buildModel } from '../../api/ai/generate-plan';
import { degreeRuleResults } from '../../api/ai/planner_validate';
import { constraintFingerprint } from '../../api/ai/plan_alternatives';
import { BME_TRACK_CATALOG_KEY, BME_TRACK_PROGRAM_ID as PROGRAM } from '../../shared/planner/bme-track-choice';
import { windowBoardId } from '../../shared/planner/window_board';

const dir = process.env.BME_PREVIEW_DIR;
const review = dir ? describe : describe.skip;
review('actual generated BME artifacts through planner model', () => {
  test('both windows and track choice stay canonical and incomplete choices cannot pass', () => {
    const main = JSON.parse(readFileSync(join(dir!, 'boards', PROGRAM + '.json'), 'utf8'));
    const earlyId = windowBoardId(PROGRAM, 1);
    const early = JSON.parse(readFileSync(join(dir!, 'boards', earlyId + '.json'), 'utf8'));
    const rule = main.metadata.degree_rules.find((r: any) => r.rule_id === 'bme-two-track-core-selection');
    const ids = [...rule.params.required_core_members.imaging_and_sensing, ...rule.params.required_core_members.materials_and_tissue,
      '0555-3110','0555-4550','0555-3140','0555-4713'];
    const state = { semesters: Object.fromEntries(main.semesters.map((s: any) => [s.semester_id, s.courses.map((c: any) => c.course_id)])) as Record<string,string[]> };
    for (const id of ids) {
      const c = main.metadata.program_repository_courses.find((c: any) => c.course_id === id);
      const sem = c.effective_allowed_semesters[0];
      expect(sem).toBeTruthy();
      state.semesters[sem].push(id);
    }
    const old = { ...process.env };
    try {
      process.env.NEXT_PUBLIC_EDITABLE_DEGREE_PREVIEWS = PROGRAM;
      process.env.VERCEL_ENV = process.env.NEXT_PUBLIC_VERCEL_ENV = 'preview';
      const ctx = { personal_status: { completed: [] }, semesters: [] };
      const make = (track_ids: Array<'imaging_and_sensing'|'materials_and_tissue'|'biomechanics'>, revision: number) =>
        buildModel(main, ctx, {}, PROGRAM, undefined, undefined, undefined, undefined, {
          aiProposal: true, bmeTrackChoice: { revision, data: { catalog_key: BME_TRACK_CATALOG_KEY, track_ids } },
        });
      const unchosen = make([], 1), pair = make(['imaging_and_sensing','materials_and_tissue'], 2), bio = make(['biomechanics','imaging_and_sensing'], 3);
      const get = (m: ReturnType<typeof make>) => degreeRuleResults(state, m).find(r => r.rule_id === rule.rule_id);
      expect(get(unchosen)?.status).toBe('needs_review');
      expect(get(pair)?.status).toBe('pass');
      expect(get(pair)?.trackAllocation?.totalSemesterHours).toBe(40);
      expect(get(bio)?.status).toBe('needs_review');
      expect(new Set([unchosen,pair,bio].map(model => constraintFingerprint({model,completedCourseIds:[],profileVersion:1}))).size).toBe(3);
      const earlyModel = buildModel(early, ctx, {}, earlyId, undefined, undefined, undefined, undefined, {
        aiProposal: true, bmeTrackChoice: {revision:2,data:{catalog_key:BME_TRACK_CATALOG_KEY,track_ids:['imaging_and_sensing','materials_and_tissue']}},
      });
      expect(earlyModel.selectedDegreeTrackIds).toBeUndefined();
      expect(earlyModel.profiles.has('0555-2910')).toBe(false);
      expect(pair.profiles.has('0555-2910')).toBe(true);
    } finally {
      for (const k of ['NEXT_PUBLIC_EDITABLE_DEGREE_PREVIEWS','VERCEL_ENV','NEXT_PUBLIC_VERCEL_ENV']) {
        if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k];
      }
    }
  });
});
