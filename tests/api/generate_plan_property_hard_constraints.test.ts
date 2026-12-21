/**
 * Property tests for the planner against the LIVE mechanical_engineering_2027
 * board (data/boards/mechanical_engineering_2027.json).
 *
 * Property under test: for every synthetic student profile in a deterministic
 * (fixed-seed) matrix — varying degree stage (completed set), currently-taking
 * set, wanted and disallowed electives — the planner never emits a schedule
 * that violates a hard constraint WITHOUT an explicit warning/error naming
 * the offending course. Hard constraints checked on the primary plan and on
 * every candidate alternative:
 *   - no course placed twice (duplicate placement) — except an is_annual
 *     course, which must occupy EVERY one of its effective semesters
 *     (partial annual placement is itself a violation);
 *   - no completed / disallowed course placed, and a currently-taking course
 *     is never re-proposed outside its board home semester (keeping it in
 *     place is the documented in-progress semantics, plan_validation rule 2a);
 *   - every wanted course placed (hard must_include), unless the response is
 *     explicitly blocked/infeasible with a reason naming it;
 *   - a course is placed only in a semester in its effective_allowed_semesters
 *     (when offering data is known; unknown offering = any semester, matching
 *     completion_analysis legality);
 *   - a placed course's prerequisites are completed, currently taken, or
 *     placed in a strictly earlier semester.
 *
 * FINDING (2026-12-21, fixed): when the student was currently taking a
 * MANDATORY course that sits on the board (the common mid-degree case), the
 * planner returned only the remaining mandatory courses (~50ms echo path):
 * no electives were filled, and a wanted elective made the whole plan
 * blocked instead of being placed. Root cause: rule-2a validation flagged
 * the course's pre-existing board-home placement in every candidate state,
 * so the search had zero legal actions. Fixed by exempting exactly that
 * home placement (inProgressHomeSemesters) and freezing currently-taking
 * courses in action enumeration; the regression case below is now a
 * regular test.
 *
 * Deterministic: mulberry32 with a fixed seed builds the profile matrix, the
 * handler runs in dev-bypass mode against the local board — no DB, no paid
 * provider. A violation that is not excused by an explicit, course-naming
 * warning/error fails the test; it is a real finding, not to be hidden.
 */
import handler from '../../api/ai/generate-plan';
import { readFileSync } from 'fs';
import { join } from 'path';
import { randomUUID } from 'crypto';
import { SESSION_COOKIE } from '../../api/ai/session_owner';

jest.setTimeout(60_000);

const BOARD = JSON.parse(readFileSync(
  join(__dirname, '..', '..', 'data', 'boards', 'mechanical_engineering_2027.json'),
  'utf8',
));

// ---- catalog ground truth, straight from the live board --------------------
interface CatalogEntry {
  nameHe: string;
  prerequisites: string[];
  /** null = offering unknown (any semester legal). */
  allowedSemesters: string[] | null;
  isAnnual: boolean;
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
      });
    }
    if (!MANDATORY.includes(course.course_id)) MANDATORY.push(course.course_id);
  }
}
const SEMESTER_ORDER: string[] = BOARD.semesters.map((s: any) => s.semester_id);
// Where each course sits on the input board (mandatory home semesters).
const BOARD_HOME = new Map<string, Set<string>>();
for (const semester of BOARD.semesters) {
  for (const course of semester.courses ?? []) {
    const homes = BOARD_HOME.get(course.course_id) ?? new Set<string>();
    homes.add(semester.semester_id);
    BOARD_HOME.set(course.course_id, homes);
  }
}
// Electives with known offering — the pool wanted/disallowed are sampled from.
const ELECTIVE_POOL = [...CATALOG.entries()]
  .filter(([id, entry]) => !MANDATORY.includes(id) && entry.allowedSemesters)
  .map(([id]) => id)
  .sort();
// The one real prerequisite chain in the live catalog (0542-4624 ← 0542-4621);
// derived, not hard-coded, so the matrix follows the data if it grows.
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
const rand = mulberry32(20261221);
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
// Degree stages: 0 / 2 / 5 / 8 mandatory completed, each with seeded
// wanted+disallowed electives; alternate a currently-taking mandatory.
[0, 2, 5, 8].forEach((completedCount, stageIdx) => {
  const completed = MANDATORY.slice(0, completedCount);
  const currentlyTaking = stageIdx % 2 === 1 && completedCount < MANDATORY.length
    ? [MANDATORY[completedCount]]
    : [];
  const exclude = new Set([...completed, ...currentlyTaking]);
  const wanted = sample(ELECTIVE_POOL, 1 + (stageIdx % 3), exclude);
  const disallowed = sample(ELECTIVE_POOL, stageIdx % 3, new Set([...exclude, ...wanted]));
  profiles.push({
    name: `stage-${completedCount}-mandatory-done`,
    completed,
    currentlyTaking,
    wanted,
    disallowed,
    knownCompletedHours: 40 + completedCount * 12,
  });
});
// Prerequisite-chain profiles: want the successor with its prerequisite
// (a) completed, (b) currently taken, (c) neither — the planner must then
// schedule the prerequisite strictly earlier or say so explicitly.
for (const { course, prerequisites } of PREREQ_CHAINS) {
  const base = { completed: MANDATORY.slice(0, 2), wanted: [course], disallowed: [] as string[], knownCompletedHours: 64 };
  profiles.push({ ...base, name: `prereq-completed-${course}`, completed: [...base.completed, ...prerequisites], currentlyTaking: [] });
  profiles.push({ ...base, name: `prereq-current-${course}`, currentlyTaking: [...prerequisites] });
  profiles.push({ ...base, name: `prereq-neither-${course}`, currentlyTaking: [] });
}
// Adversarial-but-legal inputs: wanted ∩ disallowed, and a wanted course
// that does not exist — both must surface explicitly, never as a clean plan.
profiles.push({
  name: 'wanted-and-disallowed-same-course',
  completed: MANDATORY.slice(0, 2),
  currentlyTaking: [],
  wanted: [ELECTIVE_POOL[0]],
  disallowed: [ELECTIVE_POOL[0]],
  knownCompletedHours: 64,
});
profiles.push({
  name: 'wanted-nonexistent-course',
  completed: MANDATORY.slice(0, 2),
  currentlyTaking: [],
  wanted: ['9999-9999'],
  disallowed: [],
  knownCompletedHours: 64,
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
      program_id: 'mechanical_engineering_2027',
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
  const placedAt = new Map<string, number>(); // courseId -> first semester index
  const placedIn = new Map<string, string[]>(); // courseId -> semester ids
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
        violations.push({ courseId, detail: `course not in live catalog placed (${plan.label})` });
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
  // Multi-semester placement: only an is_annual course may span semesters,
  // and then it must occupy its full effective span — never a partial one.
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
  // Prerequisites: completed / currently taken / strictly earlier semester.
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
          // "קדם-קורס חסר: <name> דורש …" warnings name the course, not its id.
          nameExcusable: true,
        });
      }
    }
  }
  // Wanted is hard: missing from a plan is a violation unless excused below
  // by an explicit blocked/infeasible explanation naming the course.
  for (const wantedId of profile.wanted) {
    if (!placedAt.has(wantedId)) {
      violations.push({
        courseId: wantedId,
        detail: `wanted course not placed (${plan.label})`,
        // "קורס שביקשת במפורש לא שובץ בתוכנית: <name>." names, not ids.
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

describe('planner property: no silent hard-constraint violation (live mechanical 2027)', () => {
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
          // Excused only by an explicit warning/error naming the course
          // (by id, or — for the two name-based messages — by Hebrew name).
          const nameHe = CATALOG.get(violation.courseId)?.nameHe;
          const excused = explicit.includes(violation.courseId)
            || (violation.nameExcusable && nameHe && explicit.includes(nameHe));
          if (!excused) {
            unexcused.push(`${violation.courseId}: ${violation.detail}`);
          }
        }
      }
      expect(unexcused).toEqual([]);
      // A blocked/infeasible outcome must always explain itself explicitly.
      if (body.blocked || body.academicDecision?.outcome === 'infeasible') {
        expect(explicit.length).toBeGreaterThan(0);
        expect(body.academicDecision?.applyEligible).not.toBe(true);
      }
    },
  );

  test('matrix actually exercised the planner (non-vacuous)', () => {
    expect(counters.profilesRun).toBe(profiles.length);
    expect(profiles.length).toBeGreaterThanOrEqual(9);
    // Real placements were checked, most with known offering data, and the
    // live prerequisite chain was exercised at least once.
    expect(counters.placements).toBeGreaterThan(40);
    expect(counters.offeringChecked).toBeGreaterThan(30);
    expect(PREREQ_CHAINS.length).toBeGreaterThan(0);
    expect(counters.prereqChecked).toBeGreaterThan(0);
    // Sanity on the ground truth itself: every mandatory course has known
    // offering inside the planning horizon.
    for (const id of MANDATORY) {
      const allowed = CATALOG.get(id)?.allowedSemesters;
      expect(allowed?.length).toBeGreaterThan(0);
      for (const sem of allowed!) expect(SEMESTER_ORDER).toContain(sem);
    }
  });
  // Regression for the finding in the header: currently-taking a mandatory
  // board course must not stop elective filling / wanted placement.
  test('currently-taking mandatory still fills electives and places wanted', async () => {
    const profile: Profile = {
      name: 'finding-current-mandatory',
      completed: MANDATORY.slice(0, 2),
      currentlyTaking: [MANDATORY[2]],
      wanted: ['0542-4135'],
      disallowed: [],
      knownCompletedHours: 64,
    };
    const res = await runProfile(profile);
    expect(res.statusCode).toBe(200);
    expect(res._body.blocked).toBe(false);
    const placed = (res._body.semesters ?? []).flatMap((s: any) => s.course_ids ?? []);
    expect(placed).toContain('0542-4135');
    // The currently-taking mandatory stays exactly in its board home slot(s).
    for (const s of res._body.semesters ?? []) {
      if ((s.course_ids ?? []).includes(MANDATORY[2])) {
        expect(BOARD_HOME.get(MANDATORY[2])?.has(s.semester_id)).toBe(true);
      }
    }
    expect(placed).toContain(MANDATORY[2]);
    // Electives filled beyond the remaining mandatory set.
    expect(new Set(placed).size).toBeGreaterThan(MANDATORY.length);
  });
});
