/**
 * Property tests for the planner against the DRAFT electrical_engineering_2027
 * board (data/boards/electrical_engineering_2027.json), the EE counterpart of
 * generate_plan_property_hard_constraints.test.ts (live mechanical 2027).
 * Preparation for a future live gate only: this file does NOT open the
 * program — a pin below asserts the registry status stays 'draft', and no
 * blocked EE decision is invented here.
 *
 * Only ENFORCED rules are asserted. In the EE spec
 * (data/degrees/tau/electrical_engineering/2027/spec.json) the nine rules
 * the generic evaluator fully interprets carry enforced_by:'evaluator'
 * (owner decision 2026-12-27) and two carry 'board' (window-0512-4013,
 * duration-8-semesters) — pinned exactly below. The remaining ten rules
 * (unmodeled conditions, malformed shapes, kinds without an evaluator)
 * stay enforced_by:'none' and are deliberately NOT asserted as enforced.
 * Years A–B board / semester_board source gaps are likewise untouched
 * (see tests/test_ee_live_gate_readiness.py pins).
 *
 * Property under test: for every synthetic student profile in a deterministic
 * (fixed-seed) matrix — varying degree stage (completed board-mandatory set),
 * currently-taking set, wanted and disallowed electives — the planner never
 * emits a schedule that violates a hard constraint WITHOUT an explicit
 * warning/error naming the offending course. Checked on the primary plan and
 * on every candidate alternative:
 *   - no course placed twice (duplicate placement; EE has no is_annual
 *     courses today, the annual-span rule is kept for when data lands);
 *   - no completed / disallowed course placed, and a currently-taking course
 *     is never re-proposed outside its board home semester;
 *   - every wanted course placed (hard must_include), unless the response is
 *     explicitly blocked/infeasible with a reason naming it;
 *   - a course is placed only in a semester in its effective_allowed_semesters
 *     (when offering data is known; unknown offering = any semester);
 *   - a placed course's prerequisites are completed, currently taken, or
 *     placed in a strictly earlier semester. NOTE: the EE catalog carries no
 *     prerequisites data at all today (pinned exact-set below), so this leg
 *     is vacuous until that data lands — it is not evidence of enforcement.
 *   - quota/categories as defined, on a non-blocked primary plan: placed
 *     weekly_hours + known completed hours reach the 179 total, and the
 *     defined minimums are met independently of the server's own report —
 *     track group ≥12 courses, advanced_labs ≥2, shaar_ruach ≥3 (spec
 *     group_minimums / categories / general_requirement). A plan that cannot
 *     meet them must instead be explicitly blocked/infeasible.
 *
 * Deterministic: mulberry32 with a fixed seed builds the profile matrix, the
 * handler runs in dev-bypass mode against the local board — no DB, no paid
 * provider. EE profiles are expensive (~1min each: 186-course catalog filling
 * a 179-hour quota), so the matrix is intentionally small (3 stages; the
 * adversarial wanted∩disallowed / nonexistent cases are engine behaviour
 * already covered by the mechanical counterpart) and the per-test timeout
 * is generous. A first CI run with 5 profiles failed the TypeScript API job
 * (10m14s vs 5m15s baseline, logs not accessible) — matrix kept minimal
 * rather than weakening any assertion.
 */
import handler from '../../api/ai/generate-plan';
import { readFileSync } from 'fs';
import { join } from 'path';
import { randomUUID } from 'crypto';
import { SESSION_COOKIE } from '../../api/ai/session_owner';
import { getProgramEntry } from '../../shared/programs';

jest.setTimeout(300_000);

const ROOT = join(__dirname, '..', '..');
const BOARD = JSON.parse(readFileSync(
  join(ROOT, 'data', 'boards', 'electrical_engineering_2027.json'), 'utf8',
));
const SPEC = JSON.parse(readFileSync(
  join(ROOT, 'data', 'degrees', 'tau', 'electrical_engineering', '2027', 'spec.json'), 'utf8',
));

// ---- catalog ground truth, straight from the draft board -------------------
interface CatalogEntry {
  nameHe: string;
  prerequisites: string[];
  /** null = offering unknown (any semester legal). */
  allowedSemesters: string[] | null;
  isAnnual: boolean;
  weeklyHours: number;
  categoryId: string | null;
}
const CATALOG = new Map<string, CatalogEntry>();
for (const course of BOARD.metadata.program_repository_courses ?? []) {
  CATALOG.set(course.course_id, {
    nameHe: course.name_he ?? course.course_id,
    prerequisites: course.prerequisites ?? [],
    allowedSemesters: course.effective_allowed_semesters?.length
      ? course.effective_allowed_semesters
      : null,
    isAnnual: course.is_annual === true,
    weeklyHours: course.weekly_hours ?? 0,
    categoryId: course.category_id ?? null,
  });
}
const MANDATORY: string[] = [];
for (const semester of BOARD.semesters) {
  for (const course of semester.courses ?? []) {
    if (!CATALOG.has(course.course_id)) {
      CATALOG.set(course.course_id, {
        nameHe: course.name_he ?? course.course_id,
        prerequisites: course.prerequisites ?? [],
        allowedSemesters: course.effective_allowed_semesters?.length
          ? course.effective_allowed_semesters
          : (course.allowed_semesters?.length ? course.allowed_semesters : null),
        isAnnual: course.is_annual === true,
        weeklyHours: course.weekly_hours ?? 0,
        categoryId: course.category_id ?? null,
      });
    }
    if (!MANDATORY.includes(course.course_id)) MANDATORY.push(course.course_id);
  }
}
const SEMESTER_ORDER: string[] = BOARD.semesters.map((s: any) => s.semester_id);
const BOARD_HOME = new Map<string, Set<string>>();
for (const semester of BOARD.semesters) {
  for (const course of semester.courses ?? []) {
    const homes = BOARD_HOME.get(course.course_id) ?? new Set<string>();
    homes.add(semester.semester_id);
    BOARD_HOME.set(course.course_id, homes);
  }
}
// Defined minimums, read from the spec — never hard-coded numbers alone.
const TOTAL_REQUIRED_HOURS: number = SPEC.total_required_credits;
const TRACK_MIN: number = SPEC.group_minimums.track;
const LABS_MIN: number = SPEC.categories.find((c: any) => c.category_id === 'advanced_labs').min_courses;
const SHAAR_MIN: number = SPEC.general_requirement.min_courses;
const TRACK_COURSES = new Set<string>(
  SPEC.categories.filter((c: any) => c.group === 'track').flatMap((c: any) => c.course_ids),
);
const LAB_COURSES = new Set<string>(
  SPEC.categories.find((c: any) => c.category_id === 'advanced_labs').course_ids,
);
const SHAAR_COURSES = new Set<string>(SPEC.general_requirement.course_ids);

// Electives with known offering — the pool wanted/disallowed are sampled from
// (track/lab electives; shaar_ruach picks are the planner's own fill).
const ELECTIVE_POOL = [...CATALOG.entries()]
  .filter(([id, entry]) => !MANDATORY.includes(id) && entry.allowedSemesters
    && entry.categoryId !== 'shaar_ruach')
  .map(([id]) => id)
  .sort();
const PREREQ_CHAINS = [...CATALOG.entries()]
  .filter(([, entry]) => entry.prerequisites.length > 0)
  .map(([id, entry]) => ({ course: id, prerequisites: entry.prerequisites }));

// ---- deterministic profile matrix ------------------------------------------
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(20261225);
function sample<T>(pool: T[], n: number, exclude: Set<T>): T[] {
  const available = pool.filter((x) => !exclude.has(x));
  const picked: T[] = [];
  while (picked.length < n && available.length > 0) {
    picked.push(available.splice(Math.floor(rand() * available.length), 1)[0]);
  }
  return picked;
}

interface Profile {
  name: string;
  completed: string[];
  currentlyTaking: string[];
  wanted: string[];
  disallowed: string[];
  knownCompletedHours: number;
}

const profiles: Profile[] = [];
// Degree stages on the years 3–4 board: 0 / 3 / 5 board-mandatory completed
// (known hours ≈ years A–B done, then progressing), seeded wanted+disallowed
// electives; alternate a currently-taking mandatory.
([
  { completedCount: 0, knownCompletedHours: 92 },
  { completedCount: 3, knownCompletedHours: 120 },
  { completedCount: 5, knownCompletedHours: 140 },
] as const).forEach(({ completedCount, knownCompletedHours }, stageIdx) => {
  const completed = MANDATORY.slice(0, completedCount);
  const currentlyTaking = stageIdx % 2 === 1 && completedCount < MANDATORY.length
    ? [MANDATORY[completedCount]]
    : [];
  const exclude = new Set([...completed, ...currentlyTaking]);
  const wanted = sample(ELECTIVE_POOL, 1 + (stageIdx % 2), exclude);
  const disallowed = sample(ELECTIVE_POOL, stageIdx % 2, new Set([...exclude, ...wanted]));
  profiles.push({
    name: `stage-${completedCount}-mandatory-done`,
    completed, currentlyTaking, wanted, disallowed, knownCompletedHours,
  });
});
// ---- harness ----------------------------------------------------------------
const makeRes = () => ({
  statusCode: 0,
  setHeader: jest.fn().mockReturnThis(),
  getHeader: jest.fn(),
  status: jest.fn(function (this: any, code: number) { this.statusCode = code; return this; }),
  json: jest.fn(function (this: any, body: any) { this._body = body; return this; }),
  write: jest.fn(),
  end: jest.fn(),
} as any);

async function runProfile(profile: Profile) {
  const res = makeRes();
  await handler({
    method: 'POST',
    headers: { cookie: `${SESSION_COOKIE}=${'5'.repeat(48)}` },
    body: {
      program_id: 'electrical_engineering_2027',
      plan_context: {
        semesters: BOARD.semesters.map((semester: any) => ({
          id: semester.semester_id,
          courses: (semester.courses ?? []).map((course: any) => ({ course_id: course.course_id })),
        })),
        personal_status: {
          completed: profile.completed.map((course_id) => ({ course_id })),
          currently_taking: profile.currentlyTaking.map((course_id) => ({ course_id })),
          planned: [],
          completed_knowledge: { status: 'known', provenance: 'explicit_user' },
        },
        total_hours_progress: {
          known_completed_hours: profile.knownCompletedHours,
          currently_planned_hours: profile.currentlyTaking.length * 3,
        },
      },
      preferences: {
        wanted_course_ids: profile.wanted,
        disallowed_course_ids: profile.disallowed,
      },
      use_academic_decision_agent: true,
      preference_profile: { version: 1, preferences: [] },
      session_token: randomUUID(),
    },
  } as any, res);
  return res;
}

interface PlacedPlan { label: string; semesters: { semesterId: string; courseIds: string[] }[] }
function plansOf(body: any): PlacedPlan[] {
  const normalize = (semesters: any[] = []) => semesters.map((s: any) => ({
    semesterId: s.semester_id ?? s.semesterId ?? s.id,
    courseIds: s.course_ids ?? s.courseIds ?? [],
  }));
  const plans: PlacedPlan[] = [{ label: 'primary', semesters: normalize(body?.semesters) }];
  const alternatives = body?.academicDecision?.candidates?.alternatives ?? [];
  alternatives.forEach((alt: any, i: number) => {
    plans.push({ label: `alternative-${i}`, semesters: normalize(alt.semesters) });
  });
  return plans;
}

/** All explicit user-facing warning/error text in the response. */
function explicitText(body: any): string {
  const parts: string[] = [
    ...(body?.errors ?? []),
    ...(body?.warnings_he ?? []),
    ...(body?.warnings ?? []),
  ];
  const reasons = body?.academicDecision?.hardConstraints?.reasons ?? [];
  for (const reason of reasons) {
    parts.push(reason.messageHe ?? '', ...(reason.courseIds ?? []));
  }
  return parts.join('\n');
}

interface Violation { courseId: string; detail: string; nameExcusable?: boolean }
function violationsOf(profile: Profile, plan: PlacedPlan): Violation[] {
  const violations: Violation[] = [];
  const placedAt = new Map<string, number>();
  const placedIn = new Map<string, string[]>();
  plan.semesters.forEach((semester, idx) => {
    for (const courseId of semester.courseIds) {
      const semesters = placedIn.get(courseId) ?? [];
      if (semesters.includes(semester.semesterId)) {
        violations.push({ courseId, detail: `duplicate placement in ${semester.semesterId} (${plan.label})` });
      }
      semesters.push(semester.semesterId);
      placedIn.set(courseId, semesters);
      if (!placedAt.has(courseId)) placedAt.set(courseId, idx);
      if (profile.completed.includes(courseId)) {
        violations.push({ courseId, detail: `completed course placed (${plan.label})` });
      }
      if (profile.currentlyTaking.includes(courseId)
        && !BOARD_HOME.get(courseId)?.has(semester.semesterId)) {
        violations.push({
          courseId,
          detail: `currently-taking course re-proposed in ${semester.semesterId} (${plan.label})`,
        });
      }
      if (profile.disallowed.includes(courseId)) {
        violations.push({ courseId, detail: `disallowed course placed (${plan.label})` });
      }
      const entry = CATALOG.get(courseId);
      if (!entry) {
        violations.push({ courseId, detail: `course not in EE catalog placed (${plan.label})` });
        continue;
      }
      if (entry.allowedSemesters && !entry.allowedSemesters.includes(semester.semesterId)) {
        violations.push({
          courseId,
          detail: `placed in ${semester.semesterId}, offered only in ${entry.allowedSemesters.join(',')} (${plan.label})`,
        });
      }
      counters.offeringChecked += entry.allowedSemesters ? 1 : 0;
    }
  });
  for (const [courseId, semesters] of placedIn) {
    const entry = CATALOG.get(courseId);
    if (!entry || semesters.length < 2) {
      if (entry?.isAnnual && entry.allowedSemesters
        && semesters.length < entry.allowedSemesters.length) {
        violations.push({
          courseId,
          detail: `partial annual placement in ${semesters.join(',')}, spans ${entry.allowedSemesters.join(',')} (${plan.label})`,
        });
      }
      continue;
    }
    if (!entry.isAnnual) {
      violations.push({ courseId, detail: `duplicate placement in ${semesters.join(',')} (${plan.label})` });
    } else if (entry.allowedSemesters
      && [...semesters].sort().join() !== [...entry.allowedSemesters].sort().join()) {
      violations.push({
        courseId,
        detail: `annual course in ${semesters.join(',')}, spans ${entry.allowedSemesters.join(',')} (${plan.label})`,
      });
    }
  }
  for (const [courseId, idx] of placedAt) {
    for (const prereq of CATALOG.get(courseId)?.prerequisites ?? []) {
      counters.prereqChecked += 1;
      const satisfied = profile.completed.includes(prereq)
        || profile.currentlyTaking.includes(prereq)
        || (placedAt.has(prereq) && placedAt.get(prereq)! < idx);
      if (!satisfied) {
        violations.push({
          courseId,
          detail: `prerequisite ${prereq} not completed/current/earlier (${plan.label})`,
          nameExcusable: true,
        });
      }
    }
  }
  for (const wantedId of profile.wanted) {
    if (!placedAt.has(wantedId)) {
      violations.push({
        courseId: wantedId,
        detail: `wanted course not placed (${plan.label})`,
        nameExcusable: true,
      });
    }
  }
  counters.placements += placedAt.size;
  return violations;
}

const counters = { placements: 0, offeringChecked: 0, prereqChecked: 0, profilesRun: 0 };

beforeAll(() => {
  process.env.AI_DEV_MODE = 'true';
  process.env.AI_DEV_BYPASS_QUOTA = 'true';
});
afterAll(() => {
  delete process.env.AI_DEV_MODE;
  delete process.env.AI_DEV_BYPASS_QUOTA;
});

describe('planner property: no silent hard-constraint violation (EE draft)', () => {
  test.each(profiles.map((p) => [p.name, p] as const))(
    'profile %s',
    async (_name, profile) => {
      const res = await runProfile(profile);
      counters.profilesRun += 1;
      expect(res.statusCode).toBe(200);
      const body = res._body;
      const explicit = explicitText(body);
      const unexcused: string[] = [];
      for (const plan of plansOf(body)) {
        for (const violation of violationsOf(profile, plan)) {
          const nameHe = CATALOG.get(violation.courseId)?.nameHe;
          const excused = explicit.includes(violation.courseId)
            || (violation.nameExcusable && nameHe && explicit.includes(nameHe));
          if (!excused) {
            unexcused.push(`${violation.courseId}: ${violation.detail}`);
          }
        }
      }
      expect(unexcused).toEqual([]);
      if (body.blocked || body.academicDecision?.outcome === 'infeasible') {
        expect(explicit.length).toBeGreaterThan(0);
        expect(body.academicDecision?.applyEligible).not.toBe(true);
      } else {
        // Quota/categories as defined, counted independently from the spec:
        // a clean (non-blocked) primary plan must actually complete them.
        const placed = new Set<string>(
          (body.semesters ?? []).flatMap((s: any) => s.course_ids ?? []),
        );
        const placedHours = [...placed]
          .reduce((sum, id) => sum + (CATALOG.get(id)?.weeklyHours ?? 0), 0);
        expect(placedHours + profile.knownCompletedHours)
          .toBeGreaterThanOrEqual(TOTAL_REQUIRED_HOURS);
        const countIn = (set: Set<string>) => [...placed].filter((id) => set.has(id)).length;
        expect(countIn(TRACK_COURSES)).toBeGreaterThanOrEqual(TRACK_MIN);
        expect(countIn(LAB_COURSES)).toBeGreaterThanOrEqual(LABS_MIN);
        expect(countIn(SHAAR_COURSES)).toBeGreaterThanOrEqual(SHAAR_MIN);
        // …and the server's own requirements report agrees it is satisfied.
        for (const req of body.requirements_status ?? []) {
          expect(req.satisfied).toBe(true);
        }
      }
    },
  );

  test('matrix actually exercised the planner (non-vacuous)', () => {
    expect(counters.profilesRun).toBe(profiles.length);
    expect(profiles.length).toBeGreaterThanOrEqual(3);
    expect(counters.placements).toBeGreaterThan(40);
    expect(counters.offeringChecked).toBeGreaterThan(35);
    // Every board-mandatory course has known offering inside the horizon.
    for (const id of MANDATORY) {
      const allowed = CATALOG.get(id)?.allowedSemesters;
      expect(allowed?.length).toBeGreaterThan(0);
      for (const sem of allowed!) expect(SEMESTER_ORDER).toContain(sem);
    }
  });

  test('EE stays draft and enforced rules are exactly the evaluated+board set (pins)', () => {
    // Tripwire: opening EE to live must be a deliberate change that updates
    // this pin (and the live-gate pins), never a side effect.
    expect(getProgramEntry('electrical_engineering_2027')?.status).toBe('draft');
    const enforced = SPEC.course_rules
      .filter((r: any) => r.enforced_by !== 'none')
      .map((r: any) => `${r.rule_id}:${r.enforced_by}`)
      .sort();
    expect(enforced).toEqual([
      'cohort-0512-4013:evaluator',
      'cohort-spring-0512-4162:evaluator',
      'core-four-distinct-tracks:evaluator',
      'duration-8-semesters:board',
      'excl-0512-1820-0368-2161:evaluator',
      'excl-0512-4264-0368-3235:evaluator',
      'excl-0512-4400-0512-4495:evaluator',
      'excl-0512-4402-0368-2162:evaluator',
      'excl-0512-4506-0512-4507:evaluator',
      'excl-0512-4861-0512-4860:evaluator',
      'labs-two-distinct-tracks:evaluator',
      'window-0512-4013:board',
      'year-0509-4010:evaluator',
      'year-0512-3000:evaluator',
    ]);
    // Defined minimums the quota/category leg relies on.
    expect([TOTAL_REQUIRED_HOURS, TRACK_MIN, LABS_MIN, SHAAR_MIN]).toEqual([179, 12, 2, 3]);
    // Known data gap, exact pin: no prerequisites data in the EE catalog, so
    // prerequisite enforcement cannot be exercised on EE yet. When the data
    // lands this pin fails and the matrix must grow prereq-chain profiles
    // (as in the mechanical counterpart) instead of staying vacuous.
    expect(PREREQ_CHAINS).toEqual([]);
    expect(counters.prereqChecked).toBe(0);
    // The one board-enforced offering window has no effective offering data
    // on the board today (unknown = any semester above); pin it so filling
    // the data is noticed here.
    expect(CATALOG.get('0512-4013')?.allowedSemesters).toBeNull();
  });
});
