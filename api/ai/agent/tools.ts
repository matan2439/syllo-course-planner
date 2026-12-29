/**
 * OpenAI Agents SDK tools for the planning co-pilot. Every academic fact comes
 * from the deterministic model/worker; the LLM only chooses which tool to call.
 * Parameters use `.nullable()` (not `.optional()`): the SDK sends strict JSON
 * schemas, where every property must be required.
 */
import { tool, type RunContext } from '@openai/agents';
import { z } from 'zod';
import { degreeYearOf, PREFERRED_ANSWERED_KEY, INTAKE_DIRECTION_ANSWERED_KEY, INTAKE_WORKLOAD_ANSWERED_KEY, INTAKE_SKIP_KEY, type ClarificationQuestionId, type PlanningSession } from './session';
import { HIGHLIGHT_TARGET_PATTERN, UI_HIGHLIGHT_TARGETS } from '../../../shared/planner/ui-highlight';
import {
  allowedSemesters,
  fact,
  grounded,
  prerequisiteStatus,
  profileFor,
  safeMutation,
  simulationValidationFromCandidateReport,
  snapshot,
} from '../planner_tools';
import { cloneState, placedCourseIds, semesterOf } from '../planner_types';
import { effectiveCategoryProgress } from '../planner_goals';
import { categoryMinimumsMet } from '../category_substitution';
import { validateCandidate } from '../planner_validate';
import { DeterministicWhatIfSimulationCapability } from '../what_if_simulation';
import { generateCandidateSet, selectCandidate } from '../candidate_set';
import { PlannerWorker } from '../planner_worker';
import { planContextToState } from '../planner_model';
import { analyzeHardConstraints } from '../hard_constraints';
import { normalizeHebrew } from '../planning_intent';
import { ACADEMIC_FOCUS_AREAS } from '../academic_interest_profile';
import { INTERNAL_DISTRIBUTION_POLICY } from '../planner_policy_context';
import { currentSemesterId, defaultTermMapping } from '../../../shared/planner/schedule';
import { checkTimetable, timetableStatus, WEEK_DAYS } from '../../../shared/planner/timetable';
import { fetchScheduleFromBidit } from './session';
import { earlyYearCoursesFor } from '../../../shared/planner/early_year_courses';
import { completedCreditHours } from '../conversation_clarification';
import type { CourseProfile } from '../course_profile';
import { coursePathway } from '../course_pathways';
import { OBJECTIVE_IDS, MARKET_PREFERENCES, setObjective, objectiveOrder, type MarketPreference } from '../../../shared/planner/planning-session';
import { loadPrerequisiteCatalog, withEquivalences } from '../prerequisites';
import { classifyVerifiedPrerequisites } from '../prerequisite_enforcement';
import { planAxisScores, axisWeightsFromObjectives } from '../plan_axis_scores';
import { axisProfileOf } from '../course_evidence_scoring';

export const AGENT_TOOL_NAMES = [
  'get_student_context', 'record_completed_courses', 'get_requirements_gap', 'search_courses', 'get_course_details',
  'get_course_syllabus', 'get_course_grades', 'explain_constraint', 'update_preferences', 'build_plan', 'add_course', 'remove_course',
  'move_course', 'replace_course', 'simulate_changes', 'validate_plan', 'check_timetable',
  'ask_student', 'submit_proposal', 'highlight_element', 'unlock_courses', 'get_course_pathway', 'decide_on_suggestions', 'update_planning_profile',
] as const;
export type AgentToolName = (typeof AGENT_TOOL_NAMES)[number];

/** Tools that never change the student's data or the draft — the course-panel engine uses only these. */
export const READ_ONLY_AGENT_TOOLS: readonly AgentToolName[] = [
  'get_student_context', 'get_requirements_gap', 'search_courses', 'get_course_details', 'get_course_syllabus',
  'get_course_grades', 'explain_constraint', 'simulate_changes', 'validate_plan', 'check_timetable', 'get_course_pathway',
];

const courseId = z.string().trim().min(1).max(128);
type Ctx = RunContext<PlanningSession>;
const sessionOf = (context?: Ctx): PlanningSession => {
  if (!context?.context) throw new Error('planner agent tool called without a PlanningSession');
  return context.context;
};

/** Wrap a tool body so the UI audit log gets started/completed/rejected events. */
function observed<A>(name: AgentToolName, body: (session: PlanningSession, args: A) => unknown) {
  return async (args: A, context?: Ctx) => {
    const session = sessionOf(context);
    session.emit({ type: 'tool_status', tool: name, status: 'started' });
    // Let a streamed "started" line flush before a long synchronous step (build_plan
    // blocks the event loop for tens of seconds), so the student sees what is running.
    await new Promise((resolve) => setImmediate(resolve));
    const result = await body(session, args);
    const rejected = typeof result === 'object' && result !== null && 'accepted' in result
      && (result as { accepted: unknown }).accepted === false;
    session.emit({ type: 'tool_status', tool: name, status: rejected ? 'rejected' : 'completed' });
    return result;
  };
}

/** Hebrew name of where allowed_semesters came from, so the model cites it instead of the syllabus. */
export function offeringSourceHe(url: string | null): string | null {
  if (!url) return null;
  if (url.includes('study-program') && url.includes('tab=schedule')) return 'מערכת השעות הרשמית של התוכנית';
  if (url.includes('search_l.aspx')) return 'חיפוש הקורסים של אוניברסיטת תל אביב';
  return null;
}

const SYLLABUS_SEMESTER_NOTE =
  'Not a source for semesters, days or hours. For which semester the course runs use get_course_details.allowed_semesters and cite its offering_source_he / offering_source_url.';

/** Which degree years the board plans, e.g. "years_1_2". */
function planningWindow(semesterIds: readonly string[]): string | null {
  const years = [...new Set(semesterIds.map(degreeYearOf).filter(Boolean))].sort();
  return years.length ? `years_${years.join('_')}` : null;
}

const nameOf = (session: PlanningSession, id: string) => session.model.profiles.get(id)?.name_he ?? null;

function semesterLoads(session: PlanningSession) {
  const { model } = session;
  const loads = session.worker.getState().semesterLoads;
  return Object.entries(loads).map(([semester_id, hours]) => ({
    semester_id,
    hours,
    over_student_cap: hours > model.maxHoursPerSemester,
    over_hard_cap: hours > model.hardCap,
  }));
}

function planSummary(session: PlanningSession) {
  const plan = session.worker.getPlan();
  return Object.entries(plan.semesters).map(([semester_id, ids]) => ({
    semester_id,
    courses: ids.map((id) => {
      const offering = session.offeringStatusOf(id, semester_id);
      return { course_id: id, name_he: nameOf(session, id), hours: session.model.profiles.get(id)?.hours ?? null,
        // Only the exceptions are spelled out: anything not "confirmed" is an estimate or a gap.
        ...(offering === 'confirmed' ? {} : { offering }) };
    }),
  }));
}

const OFFERING_NOTE = 'offering "projected" = an ESTIMATE from this year\'s pattern (that year\'s timetable is not published); "unknown" = not enough information. Say "expected", never "offered/confirmed", and tell the student the availability may change.';

function validationSummary(session: PlanningSession) {
  const report = session.worker.validateCandidate();
  return {
    valid: report.valid,
    legal: report.legal,
    complete: report.complete,
    degree_hours: report.degreeHours,
    degree_hours_required: session.model.degreeRequiredHours,
    errors_he: report.errors,
    warnings_he: report.warnings,
    missing_mandatory_course_ids: report.missingMandatory,
    unsatisfied_category_ids: report.unsatisfiedCategories,
    missing_wanted_course_ids: report.missingMustInclude,
    prerequisite_blocking_he: report.prerequisiteBlockingHe,
    prerequisite_official_data_exceptions_he: report.prerequisiteOfficialDataExceptionsHe,
    semester_loads: semesterLoads(session),
  };
}

function courseStatus(session: PlanningSession, id: string) {
  const { model } = session;
  if (model.completedCourseIds.has(id)) return 'completed';
  if (model.currentlyPlannedCourseIds?.has(id)) return 'currently_taking';
  if (model.disallowedCourseIds.has(id)) return 'avoided';
  const placed = semesterOf(session.worker.getPlan(), id);
  return placed ? `planned:${placed}` : 'available';
}

const lockConflictRows = (session: PlanningSession) => session.lockConflicts.map((conflict) => ({
  code: conflict.code,
  course_ids: conflict.courseIds,
  ...(conflict.semesterId ? { semester_id: conflict.semesterId } : {}),
  blocks_validity: conflict.blocksValidity,
  message_he: conflict.messageHe,
  resolutions_he: conflict.resolutionsHe,
}));

const LOCK_CONFLICT_NOTE = 'Locked courses collide with a rule or a request. Nothing was changed. Explain each conflict to the student (message_he), offer its resolutions_he, and ask which they choose with ask_student. Only after they answer, call unlock_courses for the courses they released.';

/** A draft change to a locked course is refused until the student releases it. */
function lockedRejection(session: PlanningSession, id: string, action: string) {
  if (!session.isLocked(id)) return null;
  return {
    accepted: false,
    locked: true,
    reason: `"${nameOf(session, id) ?? id}" is on the student's committed board and is locked: you may not ${action} it. If a change seems needed, explain why and ask the student with ask_student; only after they explicitly agree, call unlock_courses and then retry.`,
  };
}

const listOrNull = (schema: z.ZodTypeAny) => z.array(schema).max(40).nullable();

interface SearchField { text: string; weight: number; quotable: boolean }

/** What search_courses matches, strongest evidence first. */
function searchableFields(profile: CourseProfile): SearchField[] {
  const details = profile.syllabus_details;
  const field = (text: string | null | undefined, weight: number, quotable = false): SearchField[] =>
    text ? [{ text, weight, quotable }] : [];
  return [
    ...field(profile.course_id, 3),
    ...field(profile.name_he, 3),
    ...field(profile.category_name_he, 1),
    ...(details?.topics_he ?? profile.syllabus_topics_he).flatMap((topic) => field(topic, 2, true)),
    ...field(details ? details.summary_he : profile.syllabus_summary_he, 1, true),
    ...field(details?.assessment_he, 1, true),
    ...field(details?.structure_he, 1, true),
    ...(details?.complexity_notes_he ?? []).flatMap((note) => field(note, 1, true)),
  ];
}

/** Per matched term, the weight of its strongest field; plus a snippet around the first syllabus match. */
function scoreFields(fields: SearchField[], terms: string[]): { score: number; snippet: string | null } {
  let score = 0;
  let snippet: string | null = null;
  const normalized = fields.map((field) => ({ ...field, norm: normalizeHebrew(field.text).toLowerCase() }));
  for (const term of terms) {
    const hits = normalized.filter((field) => field.norm.includes(term));
    score += hits.length ? Math.max(...hits.map((field) => field.weight)) : 0;
    const quote = hits.find((field) => field.quotable);
    if (!snippet && quote) {
      const at = Math.max(0, quote.norm.indexOf(term) - 60);
      snippet = `${at > 0 ? '…' : ''}${quote.norm.slice(at, at + 160).trim()}${at + 160 < quote.norm.length ? '…' : ''}`;
    }
  }
  return { score, snippet };
}

export function buildAgentTools() {
  return [
    tool({
      name: 'get_student_context',
      description: 'Read what is known about the student: completed and current courses, stored preferences, remaining semesters, load caps, and critical inputs still missing. Call this first.',
      parameters: z.object({}),
      execute: observed('get_student_context', (session) => {
        const { model } = session;
        return grounded({
          program_id: session.input.programId,
          semester_ids: model.knownSemesterIds,
          // The student's year in the degree (their profile); null = unknown → ask (question_id degree_year).
          current_degree_year: session.input.currentDegreeYear ?? null,
          current_semester_id: currentSemesterId(session.input.currentDegreeYear, new Date()),
          planning_window: planningWindow(model.knownSemesterIds),
          completed_course_ids: [...model.completedCourseIds],
          currently_taking_course_ids: [...(model.currentlyPlannedCourseIds ?? [])],
          committed_plan: planSummary(session),
          // What this conversation already settled — never ask for it again.
          planning_session: {
            summary_he: session.planning.summary_he || null,
            recent_decisions_he: session.planning.decisions.slice(-8).map((decision) => decision.summary_he),
            profile: {
              priorities_in_order: objectiveOrder(session.planning.profile),
              unconfirmed_priorities: session.planning.profile.objectives.filter((o) => !o.confirmed).map((o) => o.id),
              directions: session.planning.profile.directions.map((d) => ({ label_he: d.label_he, anchor_course_ids: d.anchor_course_ids, confirmed: d.confirmed })),
              specialization_may_exceed_preferred_load: session.planning.profile.specialization_may_exceed_preferred_load,
              market_preference: session.planning.profile.market_preference ?? null,
              objective_weights: Object.fromEntries(session.planning.profile.objectives.filter((o) => o.confirmed).map((o) => [o.id, o.weight])),
            },
            draft: { changes: session.draftChanges().length, accepted_course_ids: [...session.acceptedCourseIds] },
            ...(session.planning.pending_question ? { open_question_he: session.planning.pending_question.question_he } : {}),
            ...(session.notReapplied.length || session.input.droppedDraftChanges?.length ? { draft_changes_no_longer_applicable: [...session.notReapplied, ...(session.input.droppedDraftChanges ?? [])].map((c) => ({ kind: c.kind, course_id: c.course_id, name_he: nameOf(session, c.course_id) })) } : {}),
          },
          // Every committed course is locked: plan around it; never move, remove or replace it.
          locked_course_ids: [...session.lockedPlacements().keys()],
          ...(session.lockConflicts.length ? { lock_conflicts: lockConflictRows(session), lock_conflicts_note: LOCK_CONFLICT_NOTE } : {}),
          preferences: {
            max_weekly_hours: model.maxHoursPerSemester,
            hard_cap_hours: model.hardCap,
            wanted_course_ids: [...(model.mustIncludeCourseIds ?? [])],
            avoided_course_ids: [...model.disallowedCourseIds],
            semester_distribution: model.distributionPolicy ?? 'neutral',
            focus_areas: session.preferences.focus_areas ?? [],
            free_days: session.preferences.free_days ?? [],
          },
          missing_critical_inputs: session.missingCriticalInputs()
            .map((input) => ({ field: input.field, message: input.message })),
          excluded_courses_asked_count: session.excludedCoursesAsked(),
          // build_plan refuses until all conditions are met.
          preferred_courses_known: session.preferredCoursesKnown(),
          avoided_courses_known: session.excludedCoursesKnown(),
          // true = first ever plan; build_plan also requires intake completion first.
          is_new_session: session.isNewPlanningSession(),
          intake_readiness: {
            direction_known: session.intakeDirectionKnown(),
            workload_known: session.intakeWorkloadKnown(),
            intake_complete: session.intakeComplete(),
          },
        });
      }),
    }),

    tool({
      name: 'record_completed_courses',
      description: 'Record the courses the student says they completed, so they are never planned again and count toward degree hours. include_years adds every official mandatory course of those degree years ([1] = "I finished year 1", [1, 2] = "I finished years 1–2"). Resolve other names with search_courses first. Tell the student what was recorded so they can correct it. Calling it with nothing to add records that the student has completed nothing yet (a first-semester student).',
      parameters: z.object({
        include_years: z.array(z.number().int().min(1).max(2)).max(2).nullable().describe('Degree years whose official mandatory courses were all completed'),
        add_course_ids: listOrNull(courseId),
        remove_course_ids: listOrNull(courseId).describe('e.g. a Years 1–2 course the student has NOT completed yet'),
      }),
      execute: observed('record_completed_courses', (session, args: {
        include_years: number[] | null; add_course_ids: string[] | null; remove_course_ids: string[] | null;
      }) => {
        const early = earlyYearCoursesFor(session.input.programId);
        const known = (id: string) => session.model.profiles.has(id) || early.some((course) => course.courseId === id);
        const unknown = [...(args.add_course_ids ?? []), ...(args.remove_course_ids ?? [])].filter((id) => !known(id));
        if (unknown.length) {
          return { accepted: false, reason: 'Unknown course ids — resolve them with search_courses first.', unknown_course_ids: unknown };
        }
        const ids = new Set(session.completedCourseIds());
        const years = new Set(args.include_years ?? []);
        for (const course of early) if (years.has(degreeYearOf(course.semesterId))) ids.add(course.courseId);
        for (const id of args.add_course_ids ?? []) ids.add(id);
        for (const id of args.remove_course_ids ?? []) ids.delete(id);
        session.setCompletedCourses([...ids]);
        const nameOfAny = (id: string) => early.find((course) => course.courseId === id)?.nameHe ?? nameOf(session, id) ?? id;
        return {
          accepted: true,
          completed_count: ids.size,
          completed_credit_hours: completedCreditHours(session.input.programId, session.input.programBoard, [...ids]),
          degree_hours_counted: session.worker.getState().degreeHours,
          removed: (args.remove_course_ids ?? []).map(nameOfAny),
          added: (args.add_course_ids ?? []).map(nameOfAny),
          note: 'Your draft changes were kept where they are still legal. Call build_plan to plan with this.',
        };
      }),
    }),

    tool({
      name: 'get_requirements_gap',
      description: 'List exactly what the current draft still lacks for the degree: missing mandatory courses, per-category remaining course counts with eligible candidates, and degree hours left.',
      parameters: z.object({}),
      execute: observed('get_requirements_gap', (session) => {
        const { model } = session;
        const plan = session.worker.getPlan();
        const placed = new Set(placedCourseIds(plan));
        const done = (id: string) => placed.has(id) || model.completedCourseIds.has(id)
          || (model.currentlyPlannedCourseIds?.has(id) ?? false);
        const state = session.worker.getState();
        const progress = effectiveCategoryProgress(plan, model);
        return grounded({
          degree_hours_required: model.degreeRequiredHours,
          degree_hours_current: state.degreeHours,
          degree_hours_remaining: Math.max(0, model.degreeRequiredHours - state.degreeHours),
          missing_mandatory: model.requiredMandatoryCourseIds.filter((id) => !done(id))
            .map((id) => ({ course_id: id, name_he: nameOf(session, id) })),
          categories: model.categories.map((category) => {
            // One-way substitution surplus (CS core -> elective) counts too,
            // matching assessCompleteness; completed surplus is already
            // inside category.required, placed surplus comes from here.
            const counted = category.candidateIds.filter(done).length
              + (progress.get(category.id)?.substitutedCount ?? 0);
            const substituteIds = (model.categorySubstitutions ?? [])
              .filter((s) => s.toCategoryId === category.id)
              .flatMap((s) => {
                const source = model.categories.find((c) => c.id === s.fromCategoryId);
                const sourceProgress = progress.get(s.fromCategoryId);
                return source && sourceProgress && categoryMinimumsMet(
                  sourceProgress.rawCount, sourceProgress.rawCredits,
                  source.required, source.requiredCredits ?? null,
                  source.maxCourses ?? null, source.maxCredits ?? null,
                ) ? source.candidateIds : [];
              });
            return {
              category_id: category.id,
              name_he: category.name,
              required_courses: category.required,
              counted_courses: counted,
              remaining_courses: Math.max(0, category.required - counted),
              eligible_candidates: [...new Set([...category.candidateIds, ...substituteIds])]
                .filter((id) => !done(id) && !model.disallowedCourseIds.has(id))
                .slice(0, 15)
                .map((id) => ({ course_id: id, name_he: nameOf(session, id) })),
            };
          }).filter((category) => category.remaining_courses > 0),
        });
      }),
    }),

    tool({
      name: 'search_courses',
      description: 'Search the program catalog by Hebrew name, course id, category or syllabus content (topics, description, assessment, structure). Name matches rank first, then syllabus matches; matched_in_syllabus_he quotes the syllabus text that matched. Use it to turn anything the student names — a course or an interest — into real course ids.',
      parameters: z.object({
        query: z.string().trim().max(200).describe('Hebrew/English words or a course id; empty string lists by filters only'),
        category_id: z.string().max(128).nullable(),
        semester_id: z.string().max(128).nullable().describe('Only courses offered in this semester'),
        limit: z.number().int().min(1).max(25).nullable(),
      }),
      execute: observed('search_courses', (session, args: { query: string; category_id: string | null; semester_id: string | null; limit: number | null }) => {
        const terms = normalizeHebrew(args.query).toLowerCase().split(' ').filter(Boolean);
        const rawQuery = args.query.trim();
        const results: Array<{ score: number; row: Record<string, unknown> }> = [];
        for (const profile of session.model.profiles.values()) {
          if (args.category_id && profile.category_id !== args.category_id) continue;
          const allowed = allowedSemesters(profile);
          if (args.semester_id && allowed && !allowed.includes(args.semester_id)) continue;
          const { score, snippet } = rawQuery === profile.course_id
            ? { score: 100, snippet: null }
            : scoreFields(searchableFields(profile), terms);
          if (terms.length && score === 0) continue;
          results.push({
            score,
            row: {
              course_id: profile.course_id,
              name_he: profile.name_he,
              hours: profile.hours,
              category_id: profile.category_id,
              category_name_he: profile.category_name_he,
              is_mandatory: profile.is_mandatory,
              course_type: profile.course_type,
              allowed_semesters: allowed,
              prerequisites: profile.prerequisites,
              topics_he: (profile.syllabus_details?.topics_he ?? profile.syllabus_topics_he).slice(0, 6),
              matched_in_syllabus_he: snippet,
              status: courseStatus(session, profile.course_id),
            },
          });
        }
        results.sort((a, b) => b.score - a.score);
        return grounded({ total_matches: results.length, courses: results.slice(0, args.limit ?? 12).map((r) => r.row) });
      }),
    }),

    tool({
      name: 'get_course_details',
      description: 'Full authoritative details of one course: hours, category, offering semesters, prerequisites and whether they are met, syllabus summary, workload.',
      parameters: z.object({ course_id: courseId, target_semester: z.string().max(128).nullable() }),
      execute: observed('get_course_details', (session, { course_id, target_semester }: { course_id: string; target_semester: string | null }) => {
        const profile = profileFor(session.worker, course_id);
        if (!profile) return grounded({ course_id, known: false }, fact('planner_model', 0));
        return grounded({
          course_id,
          known: true,
          name_he: profile.name_he,
          hours: profile.hours,
          category_id: profile.category_id,
          category_name_he: profile.category_name_he,
          is_mandatory: profile.is_mandatory,
          course_type: profile.course_type,
          allowed_semesters: allowedSemesters(profile),
          // Per semester: confirmed | projected (estimate) | unavailable | unknown — see offering_note.
          offering_by_semester: Object.fromEntries(session.model.knownSemesterIds.map((id) => [id, session.offeringStatusOf(course_id, id)])),
          offering_note: OFFERING_NOTE,
          offering_source_url: profile.provenance.offering_source_url,
          offering_source_he: offeringSourceHe(profile.provenance.offering_source_url),
          recommended_semester: profile.recommended_semester,
          prerequisites: prerequisiteStatus(session.worker, course_id, target_semester ?? undefined),
          corequisites: profile.corequisites,
          syllabus_summary_he: profile.syllabus_details?.summary_he ?? null,
          syllabus_assessment_he: profile.syllabus_details?.assessment_he ?? null,
          syllabus_structure_he: profile.syllabus_details?.structure_he ?? null,
          syllabus_url: profile.syllabus_url,
          board_grade_average: profile.grade_average,
          note: 'For the full syllabus call get_course_syllabus; for historical grades call get_course_grades.',
          workload_score: profile.workload_score,
          difficulty_score: profile.difficulty_score,
          status: courseStatus(session, course_id),
        }, fact('planner_model', profile.data_confidence, profile.provenance.name_source));
      }),
    }),

    tool({
      name: 'get_course_pathway',
      description: 'The academic path around one course, from the OFFICIAL prerequisite data: what it requires (AND/OR, and which parts the student has not met), and which courses it leads to (courses that officially require it), with whether each is offered this year. Use it to build a coherent specialization: after an anchor course, look at leads_to for the natural continuation, and say so plainly when a continuation exists but is not offered. Verified prerequisites are enforced by the planner: a course whose verified prerequisite is unmet cannot be placed in a valid proposal, so check unmet_prerequisites before recommending one. Read-only.',
      parameters: z.object({ course_id: courseId }),
      execute: observed('get_course_pathway', (session, { course_id }: { course_id: string }) => {
        if (!session.model.profiles.has(course_id)) return { course_id, known: false };
        const catalog = loadPrerequisiteCatalog();
        const placed = new Set(placedCourseIds(session.worker.getPlan()));
        const completed = new Set(session.completedCourseIds());
        const equivalencesUsed: Array<{ required: string; satisfied_by: string; status: string }> = [];
        const satisfied = withEquivalences((id) => completed.has(id) || placed.has(id), undefined,
          (use) => { if (!equivalencesUsed.some((seen) => seen.required === use.required)) equivalencesUsed.push({ required: use.required, satisfied_by: use.satisfiedBy, status: use.status }); },
          session.input.programId);
        return {
          ...coursePathway({ courseId: course_id, model: session.model, catalog, satisfied }),
          // An INFERRED equivalence is the project's judgement, not the university's: say so if you rely on it.
          ...(equivalencesUsed.length ? { equivalences_used: equivalencesUsed, equivalences_note: 'status "inferred" = not stated by the university; "registrar_listed" = the registrar lists them as alternatives elsewhere.' } : {}),
          source: 'Official TAU syllabus pages (registrar prerequisite block). prerequisite_status says how sure the data is: verified / verified_none / assumed_none_no_syllabus / unknown.',
          ...(catalog ? {} : { note: 'The prerequisite catalog is unavailable right now; treat every prerequisite as unknown.' }),
        };
      }),
    }),

    tool({
      name: 'get_course_syllabus',
      description: 'The course syllabus: what the program board carries plus the official syllabus page itself (content and aims, detailed syllabus, lecturers, teaching method, assignments). If the current year is not published yet, the latest published year comes back with from_earlier_year=true — say so. NOT a source for which semester the course runs: use get_course_details. Read-only.',
      parameters: z.object({ course_id: courseId }),
      execute: observed('get_course_syllabus', async (session, { course_id }: { course_id: string }) => {
        const profile = profileFor(session.worker, course_id);
        if (!profile?.syllabus_details) return { course_id, known: false };
        const syllabus = await session.insights.syllabus(course_id, profile.syllabus_details);
        return { name_he: profile.name_he, ...syllabus, semester_note: SYLLABUS_SEMESTER_NOTE };
      }),
    }),

    tool({
      name: 'get_course_grades',
      description: 'Historical grade statistics of one or more courses from community grade sources: overall and recent mean/median/pass rate, trend, per-lecturer means and per-semester rows. Years are as the sources label them. Use it for difficulty, grade or lecturer questions and name the sources. Pass ALL the courses you need in one call. Read-only.',
      parameters: z.object({
        course_ids: z.array(courseId).min(1).max(12),
        max_terms: z.number().int().min(1).max(30).nullable().describe('Semester rows per course, newest first (default 8)'),
      }),
      execute: observed('get_course_grades', async (session, { course_ids, max_terms }: { course_ids: string[]; max_terms: number | null }) => ({
        // One call per question, not per course: a difficulty comparison used to burn the turn budget.
        courses: await Promise.all([...new Set(course_ids)].map(async (course_id) => {
          const summary = await session.insights.grades(course_id);
          return {
            course_id,
            name_he: nameOf(session, course_id),
            ...summary,
            // Distributions feed the panel's chart; the agent needs the headline numbers.
            terms: summary.terms.slice(0, max_terms ?? 8).map(({ bins: _bins, ...term }) => term),
          };
        })),
      })),
    }),

    tool({
      name: 'explain_constraint',
      description: 'Explain the authoritative fact behind a constraint on a course (offering, prerequisites, load, completion, avoided).',
      parameters: z.object({
        course_id: courseId,
        constraint: z.enum(['offering', 'prerequisites', 'load', 'completion', 'disallowed']),
      }),
      execute: observed('explain_constraint', (session, { course_id, constraint }: { course_id: string; constraint: 'offering' | 'prerequisites' | 'load' | 'completion' | 'disallowed' }) => {
        const profile = profileFor(session.worker, course_id);
        if (!profile) return grounded({ course_id, constraint, known: false }, fact('planner_model', 0));
        const { model } = session;
        const data = constraint === 'offering'
          ? { allowed_semesters: allowedSemesters(profile), recommended_semester: profile.recommended_semester }
          : constraint === 'prerequisites'
            ? prerequisiteStatus(session.worker, course_id)
            : constraint === 'completion'
              ? { completed: model.completedCourseIds.has(course_id), currently_taking: model.currentlyPlannedCourseIds?.has(course_id) ?? false }
              : constraint === 'disallowed'
                ? { avoided: model.disallowedCourseIds.has(course_id) || profile.excluded, exclusion_reason: profile.exclusion_reason }
                : { course_hours: profile.hours, semester_loads: semesterLoads(session), max_hours: model.maxHoursPerSemester, hard_cap: model.hardCap };
        return grounded({ course_id, constraint, ...data }, fact('planner_model', profile.data_confidence, profile.provenance.source));
      }),
    }),

    tool({
      name: 'update_preferences',
      description: 'Record preferences the student stated, as binding planner constraints. wanted = must be in the plan; avoided = must never be in the plan (only when the student clearly refuses a course). Rebuilds the planner and RESETS the draft to the committed board, so call build_plan afterwards. Returns conflicts the planner detected.',
      parameters: z.object({
        max_weekly_hours: z.number().min(6).max(30).nullable(),
        add_wanted_course_ids: listOrNull(courseId),
        remove_wanted_course_ids: listOrNull(courseId),
        add_avoided_course_ids: listOrNull(courseId),
        remove_avoided_course_ids: listOrNull(courseId),
        semester_distribution: z.enum(['balanced', 'compact', 'neutral']).nullable()
          .describe('balanced = spread load evenly; compact = fewer active semesters'),
        focus_areas: z.array(z.enum(ACADEMIC_FOCUS_AREAS)).max(5).nullable()
          .describe('Academic interests used to prefer matching electives (replaces the stored list)'),
        free_days: z.array(z.enum(WEEK_DAYS)).max(5).nullable()
          .describe('Weekdays the student wants free of classes (א=Sunday … ו=Friday); checked with check_timetable'),
        excluded_courses_answered: z.boolean().nullable()
          .describe('true when the student answered the courses-to-leave-out question, including "none"'),
        preferred_courses_answered: z.boolean().nullable()
          .describe('true when the student answered which courses they would like included, including "none"'),
        intake_direction_answered: z.boolean().nullish()
          .describe('true when the student answered the academic direction/specialization question (even "no preference")'),
        intake_workload_answered: z.boolean().nullish()
          .describe('true when the student answered the workload/schedule question (even "no constraints")'),
        intake_skip: z.boolean().nullish()
          .describe('true when the student explicitly asked to skip intake and build immediately'),
      }),
      execute: observed('update_preferences', (session, args: {
        preferred_courses_answered?: boolean | null;
        max_weekly_hours: number | null;
        add_wanted_course_ids: string[] | null; remove_wanted_course_ids: string[] | null;
        add_avoided_course_ids: string[] | null; remove_avoided_course_ids: string[] | null;
        semester_distribution: 'balanced' | 'compact' | 'neutral' | null;
        focus_areas: string[] | null;
        free_days: string[] | null;
        excluded_courses_answered: boolean | null;
        intake_direction_answered?: boolean | null;
        intake_workload_answered?: boolean | null;
        intake_skip?: boolean | null;
      }) => {
        const known = (id: string) => session.model.profiles.has(id);
        const all = [...(args.add_wanted_course_ids ?? []), ...(args.add_avoided_course_ids ?? [])];
        const unknown = all.filter((id) => !known(id));
        if (unknown.length) {
          return { accepted: false, reason: 'Unknown course ids — resolve them with search_courses first.', unknown_course_ids: unknown };
        }
        const prefs = session.preferences;
        const setOf = (key: string) => new Set(Array.isArray(prefs[key]) ? prefs[key] as string[] : []);
        const wanted = setOf('wanted_course_ids');
        const avoided = setOf('disallowed_course_ids');
        for (const id of args.remove_wanted_course_ids ?? []) wanted.delete(id);
        for (const id of args.remove_avoided_course_ids ?? []) avoided.delete(id);
        for (const id of args.add_wanted_course_ids ?? []) { wanted.add(id); avoided.delete(id); }
        // A course the degree requires cannot be left out: it stays in the plan and the student is told so.
        const requiredKept = (args.add_avoided_course_ids ?? []).filter((id) => session.model.profiles.get(id)?.is_mandatory);
        for (const id of args.add_avoided_course_ids ?? []) {
          if (requiredKept.includes(id)) continue;
          avoided.add(id); wanted.delete(id);
        }

        // Only changed lists are written (a move between lists changes both): an
        // untouched, unanswered leave-out list must stay unknown, not become "none".
        const changed = (key: string, next: Set<string>) =>
          JSON.stringify([...setOf(key)].sort()) !== JSON.stringify([...next].sort());
        const patch: Record<string, unknown> = {};
        if (changed('wanted_course_ids', wanted)) patch.wanted_course_ids = [...wanted];
        if (changed('disallowed_course_ids', avoided) || args.excluded_courses_answered) {
          patch.disallowed_course_ids = [...avoided];
        }
        if (args.preferred_courses_answered) patch[PREFERRED_ANSWERED_KEY] = true;
        if (args.intake_direction_answered) patch[INTAKE_DIRECTION_ANSWERED_KEY] = true;
        if (args.intake_workload_answered) patch[INTAKE_WORKLOAD_ANSWERED_KEY] = true;
        if (args.intake_skip) patch[INTAKE_SKIP_KEY] = true;
        if (args.max_weekly_hours !== null) patch.max_weekly_hours = args.max_weekly_hours;
        if (args.focus_areas !== null) patch.focus_areas = args.focus_areas;
        if (args.free_days !== null) patch.free_days = args.free_days;
        if (args.semester_distribution !== null) {
          patch[INTERNAL_DISTRIBUTION_POLICY] = args.semester_distribution === 'neutral' ? undefined : args.semester_distribution;
        }
        session.updatePreferences(patch);
        const hard = analyzeHardConstraints(session.model);
        return {
          accepted: true,
          stored_preferences: {
            max_weekly_hours: session.model.maxHoursPerSemester,
            wanted_course_ids: [...wanted],
            avoided_course_ids: [...avoided],
            semester_distribution: session.model.distributionPolicy ?? 'neutral',
            focus_areas: session.preferences.focus_areas ?? [],
            free_days: session.preferences.free_days ?? [],
          },
          feasible: hard.outcome === 'feasible',
          ...(requiredKept.length ? {
            required_courses_kept: requiredKept.map((id) => ({ course_id: id, name_he: nameOf(session, id) })),
            required_courses_note: 'These courses are required for the degree, so they were NOT marked as avoided and stay in the plan. Tell the student this explicitly, by course name.',
          } : {}),
          conflicts: hard.reasons.map((reason) => ({ code: reason.code, course_ids: reason.courseIds, message_he: reason.messageHe })),
          note: 'Your draft changes were kept where they are still legal (draft_changes_dropped lists the rest). Call build_plan next.',
          ...(session.notReapplied.length ? { draft_changes_dropped: session.notReapplied.map((c) => ({ kind: c.kind, course_id: c.course_id, name_he: nameOf(session, c.course_id) })) } : {}),
        };
      }),
    }),

    tool({
      name: 'build_plan',
      description: 'Run the deterministic degree planner with the current preferences, starting from the CURRENT DRAFT (the committed board plus what you and the student already worked out), and make its best valid plan the working draft. Refinements keep earlier accepted choices; pass start_over true only when the student wants to begin again from the committed board. Returns the plan, per-semester loads and validation. Refused until the student was asked which courses they prefer and which to avoid. only_years limits the plan to the degree years the student asked for; from_semester_id sets the earliest semester new courses may land in.',
      parameters: z.object({
        only_years: z.array(z.number().int().min(1).max(8)).max(8).nullable()
          .describe('Degree years the student asked to plan, e.g. [4] for "year 4 only" / "רק שנה ד". null = the whole board. New courses are placed ONLY in these years; courses already placed in other years are not touched.'),
        from_semester_id: z.string().max(128).nullable().optional()
          .describe('Earliest semester new courses may be placed in, inclusive, when the student named one: "year_3_semester_b" for "מג׳-ב׳ והלאה", or the current_semester_id when they explicitly asked to plan the current semester too. null/omitted = default: new courses only after the current semester. Courses already placed before it are not touched.'),
        start_over: z.boolean().nullable().describe('true = discard the draft and plan again from the committed board; null/false = refine the current draft'),
      }),
      execute: observed('build_plan', (session, args: { only_years?: number[] | null; from_semester_id?: string | null; start_over?: boolean | null }) => {
        // Light intake: an explicit "רק תבנה לי תוכנית" (intake_skip) bypasses
        // BOTH intake gates and builds with reasonable defaults; the detailed
        // questions stay available afterwards as refinements.
        const missing = session.intakeSkipped() ? [] : [
          ...(session.preferredCoursesKnown() ? [] : ['preferred_courses']),
          ...(session.excludedCoursesKnown() ? [] : ['avoided_courses']),
        ];
        if (missing.length) {
          return {
            accepted: false,
            missing,
            reason: 'Before building, ask the student ONE short question with ask_student covering what is missing: which courses they would like included (asks_preferred_courses true) and which to leave out (question_id excluded_courses). When they answer, record it with update_preferences (preferred_courses_answered / excluded_courses_answered true, also for "none"), then call build_plan.',
          };
        }
        // For a brand-new session, interests/direction must be known before the first plan
        // (or explicitly "no preference"); workload alone does not unlock it. Grade-average
        // weight and market preference are adaptive follow-ups, not gates. The student can
        // always skip by saying "just build it", which sets intake_skip via update_preferences.
        if (session.isNewPlanningSession() && !session.intakeComplete()) {
          return {
            accepted: false,
            reason: 'Before the first plan, ask ONE question about what interests the student / which specialization direction they lean to (or "no preference"), shaped by anything they already said — not a fixed questionnaire. If the student says "just build the plan" or similar, call update_preferences with intake_skip: true and proceed immediately. Record the answer with focus_areas and intake_direction_answered: true (also for "no preference"), then follow up adaptively only if it would change the plan: how much the grade average matters vs specialization depth (record as the grade_average priority weight the STUDENT chooses), and whether job-market demand or salary matters to them (market_preference).',
          };
        }
        const unknownYears = (args.only_years ?? []).filter((year) => !session.model.knownSemesterIds.some((id) => degreeYearOf(id) === year));
        if (unknownYears.length) {
          return { accepted: false, reason: `This board has no semesters for degree year(s) ${unknownYears.join(', ')}. Known semesters: ${session.model.knownSemesterIds.join(', ')}.` };
        }
        if (args.from_semester_id && !session.model.knownSemesterIds.includes(args.from_semester_id)) {
          return { accepted: false, reason: `Unknown from_semester_id "${args.from_semester_id}". Known semesters: ${session.model.knownSemesterIds.join(', ')}.` };
        }
        if (args.start_over) { session.acceptedCourseIds.clear(); session.rebuild(); }
        session.setScope(args.only_years ?? null, args.from_semester_id ?? null);
        // Invalid locked placements are tolerated by the SEARCH only, so the rest of the board is still
        // planned; the strict model validates the result, which stays invalid until the student decides.
        const model = session.searchModel();
        // Refine the CURRENT draft, not the committed board: earlier work and accepted choices carry over.
        const initialState = cloneState(session.worker.getPlan());
        const pinnedHome = Object.fromEntries([...session.lockedPlacements()].map(([id, homes]) => [id, homes[0]]));
        const axisWeights = axisWeightsFromObjectives(session.planning.profile.objectives);
        const set = generateCandidateSet({
          buildModel: () => model,
          policy: model.distributionPolicy ?? 'neutral',
          initialState,
          pinnedHome,
          profileVersion: 0,
          // the student's stated grade_average / market_demand weights steer
          // candidate ranking (candidate_set tier rules); market steers by its
          // directional estimate level only, never a fabricated figure.
          ...(axisWeights ? { axisWeights } : {}),
          // ponytail: under half the default search budget (best plan + two alternatives):
          // a chat turn must stay responsive and inside Vercel's 300s limit even if the
          // agent builds twice. Raise it when the planner gets faster.
          maxRuns: 3,
        });
        const selected = selectCandidate(set);
        session.candidateSet = set;
        session.worker = new PlannerWorker(session.model, cloneState(selected?.state ?? set.legacyState), { topN: 6, rolloutSteps: 80 });
        const outOfScope = session.outOfScopePlacements();
        const outOfWindow = session.outOfWindowPlacements();
        const invalidLock = session.hasInvalidLockedPlacement();
        // Verified official prerequisites BLOCK: the search already avoids
        // creating a blocking violation, so anything classified blocking
        // here (e.g. pre-placed by the student) makes the draft invalid —
        // validation.errors_he names it. Official-data exceptions (registrar
        // inconsistency / inherited from the committed board) are disclosed,
        // never blocking.
        const enforcement = classifyVerifiedPrerequisites(session.worker.getPlan(), session.model);
        const prereqWarnings = [...enforcement.blocking, ...enforcement.officialDataExceptions].map((v) => ({
          course_id: v.courseId,
          name_he: nameOf(session, v.courseId),
          semester_id: v.semesterId,
          classification: v.classification,
          message_he: v.messageHe,
        }));
        // Why evidence scoring preferred these electives: syllabus text that
        // matched a stated interest, plus cited external sources when used.
        const placedNow = new Set(placedCourseIds(session.worker.getPlan()));
        const evidenceRows = [...(session.model.courseEvidenceById ?? [])]
          .filter(([id]) => placedNow.has(id))
          .map(([id, fit]) => ({
            course_id: id,
            name_he: nameOf(session, id),
            matched_areas: fit.matchedAreas,
            matched_in_syllabus_he: fit.matchedInSyllabus,
            ...(fit.externalSources.length ? { external_sources: fit.externalSources } : {}),
          }));
        return {
          accepted: Boolean(selected) && !invalidLock,
          ...(invalidLock ? { reason: 'A committed course breaks an availability rule (lock_conflicts with blocks_validity). The rest of the board was planned around it, so this is a PARTIAL plan: it is not fully valid. You may submit it — it will be labelled as unresolved — but you must explain the conflict and its valid alternatives and let the student decide; never describe it as a valid plan.' } : {}),
          ...((session.scopeYears || session.scopeFromSemesterId) ? {
            ...(session.scopeYears ? { scope_years: session.scopeYears } : {}),
            ...(session.scopeFromSemesterId ? { scope_from_semester_id: session.scopeFromSemesterId } : {}),
            scope_note: session.scopeFromSemesterId
              ? (selected
                ? `Only semesters from ${session.scopeFromSemesterId} onward were planned; every course already placed before it is unchanged.`
                : `The degree requirements cannot all be met from ${session.scopeFromSemesterId} onward. Do NOT place courses before ${session.scopeFromSemesterId}: tell the student which requirements remain (get_requirements_gap) and ask whether to widen the scope.`)
              : (selected
                ? 'Only these degree years were planned; every course already placed in other years is unchanged.'
                : 'The degree requirements cannot all be met inside the requested years. Do NOT place courses in other years: tell the student which requirements remain (get_requirements_gap) and ask whether to widen the scope.'),
            ...(outOfScope.length ? { out_of_scope_placements: outOfScope } : {}),
          } : {}),
          ...(outOfWindow.length ? {
            out_of_window_placements: outOfWindow,
            out_of_window_note: session.scopeFromSemesterId
              ? `These NEW placements sit before ${session.scopeFromSemesterId} or outside the requested years and will block submit_proposal. Move them to ${session.scopeFromSemesterId} or later, inside the requested years.`
              : 'These NEW placements sit in the current/past semester or outside the requested years and will block submit_proposal. Move them to a future semester inside the requested years.',
          } : {}),
          ...(selected || invalidLock ? {} : { reason: 'The planner found no plan satisfying every rule and constraint; the draft below is its best attempt.' }),
          planner_rationale_he: selected?.rationaleHe ?? null,
          ...(set.axisRanking ? (() => {
            const axis = selected
              ? planAxisScores(
                  Object.entries(selected.state.semesters).map(([semesterId, courseIds]) => ({ semesterId, courseIds })),
                  (id) => axisProfileOf(session.model.profiles.get(id)),
                )
              : null;
            const gradeNote = set.axisRanking.gradeTier !== 'off' && axis?.grade.value !== null && axis
              ? (set.axisRanking.orderChangedByGrade
                  ? `הדירוג הושפע מהדגש שביקשת על ממוצע הציונים: התוכנית המומלצת עם ממוצע היסטורי משוקלל ${axis.grade.value.toFixed(1)} (על ${axis.grade.gradedHours} מתוך ${axis.grade.totalHours} ש״ש עם נתון).`
                  : `הדגש שביקשת על ממוצע הציונים נלקח בחשבון בדירוג (ממוצע היסטורי משוקלל ${axis.grade.value.toFixed(1)}, על ${axis.grade.gradedHours} מתוך ${axis.grade.totalHours} ש״ש עם נתון), ולא שינה את הסדר הפעם.`)
              : null;
            const marketNote = (set.axisRanking.marketWeight ?? 0) > 0 && axis
              ? (axis.market.status === 'directional_estimate'
                  ? `${axis.market.labelHe}. ${set.axisRanking.orderChangedByMarket
                      ? 'הדגש שביקשת על שוק העבודה השפיע על הדירוג.'
                      : 'הדגש שביקשת על שוק העבודה נלקח בחשבון בדירוג, ולא שינה את הסדר הפעם.'}`
                  : `${axis.market.labelHe}, לכן משקל השוק לא שינה את הדירוג.`)
              : null;
            return {
              axis_ranking: {
                grade_weight: set.axisRanking.gradeWeight,
                grade_tier: set.axisRanking.gradeTier,
                order_changed_by_grade: set.axisRanking.orderChangedByGrade,
                market_weight: set.axisRanking.marketWeight,
                market_tier: set.axisRanking.marketTier,
                market_status: set.axisRanking.marketStatus,
                order_changed_by_market: set.axisRanking.orderChangedByMarket,
                ...(axis ? { market_estimate_he: axis.market.labelHe } : {}),
              },
              ...([gradeNote, marketNote].filter(Boolean).length
                ? { axis_ranking_note_he: [gradeNote, marketNote].filter(Boolean).join(' ') }
                : {}),
            };
          })() : {}),
          ...(session.lockConflicts.length ? { lock_conflicts: lockConflictRows(session), lock_conflicts_note: LOCK_CONFLICT_NOTE } : {}),
          plan: planSummary(session),
          ...(session.projectedPlacements().length ? { projected_placements: session.projectedPlacements(), offering_note: OFFERING_NOTE } : {}),
          ...(prereqWarnings.length ? { prerequisite_warnings: prereqWarnings, prerequisite_note: 'Verified official prerequisites are BLOCKING, not advisory: a classification=blocking entry means the plan is NOT valid until the prerequisite is completed, placed earlier, or the course is delayed/removed — say so plainly and include it in tradeoffs_he. classification=official_data_exception is a registrar/program data inconsistency (or inherited from the committed board): it does not block, but disclose it by name and suggest checking with the program secretariat.' } : {}),
          ...(evidenceRows.length ? { evidence_fit: evidenceRows, evidence_note: 'These electives scored on syllabus evidence: matched_in_syllabus_he quotes the official syllabus text matching the student interest; external_sources, when present, are the cited sources behind the boost. Quote the match when explaining the choice.' } : {}),
          validation: validationSummary(session),
        };
      }),
    }),

    tool({
      name: 'add_course',
      description: 'Place a course in the draft. Omit semester_id (null) to let the planner pick the best legal semester. Rejected with reasons if illegal.',
      parameters: z.object({ course_id: courseId, semester_id: z.string().max(128).nullable() }),
      execute: observed('add_course', (session, { course_id, semester_id }: { course_id: string; semester_id: string | null }) =>
        safeMutation(session.worker, () => session.worker.addCourse(course_id, semester_id ?? undefined, 'llm'))),
    }),
    tool({
      name: 'remove_course',
      description: 'Remove a course from the draft.',
      parameters: z.object({ course_id: courseId }),
      execute: observed('remove_course', (session, { course_id }: { course_id: string }) =>
        lockedRejection(session, course_id, 'remove')
        ?? safeMutation(session.worker, () => session.worker.removeCourse(course_id, 'llm'))),
    }),
    tool({
      name: 'move_course',
      description: 'Move a placed course to another semester. Rejected with reasons if illegal.',
      parameters: z.object({ course_id: courseId, to_semester_id: z.string().max(128) }),
      execute: observed('move_course', (session, { course_id, to_semester_id }: { course_id: string; to_semester_id: string }) =>
        lockedRejection(session, course_id, 'move')
        ?? safeMutation(session.worker, () => session.worker.moveCourse(course_id, to_semester_id, 'llm'))),
    }),
    tool({
      name: 'replace_course',
      description: 'Swap a placed course for another one (e.g. an elective the student prefers).',
      parameters: z.object({ out_course_id: courseId, in_course_id: courseId, semester_id: z.string().max(128).nullable() }),
      execute: observed('replace_course', (session, { out_course_id, in_course_id, semester_id }: { out_course_id: string; in_course_id: string; semester_id: string | null }) =>
        lockedRejection(session, out_course_id, 'replace')
        ?? safeMutation(session.worker, () => session.worker.replaceCourse(out_course_id, in_course_id, semester_id ?? undefined, 'llm'))),
    }),

    tool({
      name: 'decide_on_suggestions',
      description: 'Record the student\'s verdict on courses YOU suggested in the draft. accept = the student said yes: the course stays exactly where the draft put it, and is not re-planned. reject = the student said no: it leaves the draft and is never suggested again (a committed course cannot be rejected here — that is unlock_courses). Call it as soon as the student reacts to a suggestion, for each course separately; do not wait for the end.',
      parameters: z.object({
        accept_course_ids: listOrNull(courseId),
        reject_course_ids: listOrNull(courseId),
        student_words_he: z.string().trim().min(1).max(300).describe("The student's own words that decided it"),
      }),
      execute: observed('decide_on_suggestions', (session, args: { accept_course_ids: string[] | null; reject_course_ids: string[] | null; student_words_he: string }) => {
        const committed = session.committedPlacements();
        const reject = (args.reject_course_ids ?? []).filter((id) => session.model.profiles.has(id));
        const onBoard = reject.filter((id) => committed.has(id));
        if (onBoard.length) return { accepted: false, reason: 'These courses are on the committed board and locked. If the student wants them gone, ask and use unlock_courses.', course_ids: onBoard };
        const acceptResult = session.acceptDraftCourses(args.accept_course_ids ?? []);
        if (reject.length) {
          const avoided = new Set(Array.isArray(session.preferences.disallowed_course_ids) ? session.preferences.disallowed_course_ids as string[] : []);
          for (const id of reject) { avoided.add(id); session.acceptedCourseIds.delete(id); }
          session.updatePreferences({ disallowed_course_ids: [...avoided] });
        }
        const names = (ids: string[]) => ids.map((id) => nameOf(session, id) ?? id).join(', ');
        if (acceptResult.accepted.length) session.recordDecision(`אושרו: ${names(acceptResult.accepted)}`);
        if (reject.length) session.recordDecision(`נדחו: ${names(reject)}`);
        return {
          accepted: true,
          accepted_courses: acceptResult.accepted.map((id) => ({ course_id: id, name_he: nameOf(session, id) })),
          rejected_courses: reject.map((id) => ({ course_id: id, name_he: nameOf(session, id) })),
          ...(acceptResult.notInDraft.length ? { not_in_draft: acceptResult.notInDraft, note: 'These were not suggested additions in the draft, so there was nothing to accept.' } : {}),
          plan: planSummary(session),
        };
      }),
    }),

    tool({
      name: 'update_planning_profile',
      description: 'Remember what the student wants, as it develops through the conversation: priorities (specialization, degree_progress, load_balance, campus_days, free_days, grade_average, market_demand — grade_average and market_demand weights float with what the student states, never a fixed default), specialization directions under discussion, free days, a preferred weekly load, whether they accept a heavier semester for specialization, and market_preference (open_jobs / salary / both / none — which labor-market signal they care about). Priorities the student STATES count at once; ones you only INFER count only after they confirm — ask. Never put hard academic rules here. Call it whenever the student says something that changes what the plan should optimize, then continue the conversation: the change updates the existing draft, it does not restart it.',
      parameters: z.object({
        priorities: z.array(z.object({
          id: z.enum(OBJECTIVE_IDS), weight: z.number().min(0).max(1),
          basis: z.enum(['stated', 'inferred']).describe('stated = the student said it; inferred = your reading, which they must confirm'),
        })).max(OBJECTIVE_IDS.length).nullable(),
        directions: z.array(z.object({
          label_he: z.string().trim().min(1).max(80),
          anchor_course_ids: z.array(courseId).max(8),
          basis: z.enum(['stated', 'inferred']),
        })).max(5).nullable().describe('Replaces the list of specialization directions'),
        free_days: z.array(z.enum(WEEK_DAYS)).max(5).nullable(),
        max_weekly_hours: z.number().min(6).max(30).nullable(),
        specialization_may_exceed_preferred_load: z.boolean().nullable().describe('true only when the student explicitly prioritized specialization over a lighter semester'),
        market_preference: z.enum(MARKET_PREFERENCES).nullable().optional().describe('Which market signal the student cares about: open_jobs, salary, both, or none; omit when not discussed'),
        decision_he: z.string().trim().max(300).nullable().describe('One line for the decision log, in Hebrew'),
      }),
      execute: observed('update_planning_profile', (session, args: {
        priorities: Array<{ id: (typeof OBJECTIVE_IDS)[number]; weight: number; basis: 'stated' | 'inferred' }> | null;
        directions: Array<{ label_he: string; anchor_course_ids: string[]; basis: 'stated' | 'inferred' }> | null;
        free_days: string[] | null; max_weekly_hours: number | null; specialization_may_exceed_preferred_load: boolean | null; decision_he: string | null;
        market_preference?: MarketPreference | null;
      }) => {
        const unknown = (args.directions ?? []).flatMap((d) => d.anchor_course_ids).filter((id) => !session.model.profiles.has(id));
        if (unknown.length) return { accepted: false, reason: 'Unknown course ids — resolve them with search_courses first.', unknown_course_ids: unknown };
        let profile = session.planning.profile;
        for (const priority of args.priorities ?? []) profile = setObjective(profile, priority.id, priority.weight, priority.basis);
        if (args.directions) profile = { ...profile, directions: args.directions.map((d) => ({ label_he: d.label_he, anchor_course_ids: d.anchor_course_ids, source: d.basis, confirmed: d.basis === 'stated' })) };
        if (args.free_days) profile = { ...profile, free_days: args.free_days as typeof profile.free_days };
        if (args.max_weekly_hours !== null) profile = { ...profile, max_weekly_hours: args.max_weekly_hours };
        if (args.specialization_may_exceed_preferred_load !== null) profile = { ...profile, specialization_may_exceed_preferred_load: args.specialization_may_exceed_preferred_load };
        if (args.market_preference !== undefined) profile = { ...profile, market_preference: args.market_preference };
        session.planning = { ...session.planning, profile };
        if (args.decision_he) session.recordDecision(args.decision_he);
        // The planner reads these two from the stored preferences, so they are written there too.
        const patch: Record<string, unknown> = {};
        if (args.free_days) patch.free_days = args.free_days;
        if (args.max_weekly_hours !== null) patch.max_weekly_hours = args.max_weekly_hours;
        if (Object.keys(patch).length) session.updatePreferences(patch);
        return {
          accepted: true,
          priorities_in_order: objectiveOrder(profile),
          awaiting_confirmation: profile.objectives.filter((o) => !o.confirmed).map((o) => o.id),
          directions: profile.directions.map((d) => ({ label_he: d.label_he, confirmed: d.confirmed })),
          market_preference: profile.market_preference ?? null,
          note: 'Saved. The draft is unchanged — call build_plan to refine it around this when it is time.',
        };
      }),
    }),

    tool({
      name: 'unlock_courses',
      description: 'Release committed (locked) courses so the draft may move, remove or replace them. Call it ONLY after the student explicitly said, in this conversation, that these specific courses may be changed — quote their words. Never call it on your own judgment. The draft is kept; the committed board itself changes only when the student applies a proposal.',
      parameters: z.object({
        course_ids: z.array(courseId).min(1).max(20),
        student_words_he: z.string().trim().min(1).max(300).describe("The student's own sentence that authorizes changing these courses"),
      }),
      execute: observed('unlock_courses', (session, { course_ids }: { course_ids: string[]; student_words_he: string }) => {
        const notOnBoard = course_ids.filter((id) => !session.committedPlacements().has(id));
        if (notOnBoard.length) return { accepted: false, reason: 'These courses are not on the committed board, so there is nothing to unlock.', course_ids: notOnBoard };
        session.unlock(course_ids);
        return {
          accepted: true,
          unlocked: course_ids.map((id) => ({ course_id: id, name_he: nameOf(session, id) })),
          note: 'Only these courses may now be moved, removed or replaced in the draft. Every other committed course stays locked.',
          ...(session.lockConflicts.length ? { lock_conflicts: lockConflictRows(session) } : {}),
        };
      }),
    }),

    tool({
      name: 'simulate_changes',
      description: 'Answer "what if" questions: apply hypothetical add/remove/move changes to a copy of the draft and return the validation. Never changes the draft.',
      parameters: z.object({
        changes: z.array(z.object({
          kind: z.enum(['add_course', 'remove_course', 'move_course']),
          course_id: courseId,
          semester_id: z.string().max(128).nullable().describe('Target semester for add_course / move_course'),
        })).min(1).max(20),
      }),
      execute: observed('simulate_changes', async (session, { changes }: { changes: Array<{ kind: 'add_course' | 'remove_course' | 'move_course'; course_id: string; semester_id: string | null }> }) => {
        const baseline = cloneState(session.worker.getPlan());
        const { model } = session;
        const pinnedHome = Object.fromEntries([...model.pinnedCourseIds].flatMap((id) => {
          const semester = semesterOf(baseline, id);
          return semester ? [[id, semester]] : [];
        }));
        const simulation = new DeterministicWhatIfSimulationCapability({
          validateState: (state) => simulationValidationFromCandidateReport(
            validateCandidate(state as typeof baseline, model, pinnedHome), model.degreeRequiredHours),
        });
        const mapped = changes.map((change) => change.kind === 'remove_course'
          ? { kind: 'remove_course' as const, courseId: change.course_id }
          : change.kind === 'move_course'
            ? { kind: 'move_course' as const, courseId: change.course_id, toSemester: change.semester_id ?? '' }
            : { kind: 'add_course' as const, courseId: change.course_id, semesterId: change.semester_id ?? '' });
        return grounded(await simulation.simulate({ baseline, changes: mapped }));
      }),
    }),

    tool({
      name: 'validate_plan',
      description: 'Validate the current draft against every degree rule and the student caps. Read-only.',
      parameters: z.object({}),
      execute: observed('validate_plan', (session) => ({ ...validationSummary(session), ...snapshot(session.worker) })),
    }),

    tool({
      name: 'check_timetable',
      description: 'Check the weekly timetable of one draft semester (use it for the upcoming semester): can one group per lecture/recitation/lab be chosen for every course with no overlap and nothing on the free days? Source: bid-it (unofficial, only currently published timetables). Read-only.',
      parameters: z.object({
        semester_id: z.string().max(128),
        free_days: z.array(z.enum(WEEK_DAYS)).max(5).nullable().describe('Override; null = the stored free_days preference'),
      }),
      execute: observed('check_timetable', async (session, args: { semester_id: string; free_days: string[] | null }) => {
        const courseIds = session.worker.getPlan().semesters[args.semester_id];
        if (!courseIds) return { accepted: false, reason: `Unknown semester_id. Known: ${session.model.knownSemesterIds.join(', ')}` };
        const term = defaultTermMapping(session.model.knownSemesterIds, new Date(), session.input.currentDegreeYear)[args.semester_id];
        const freeDays = args.free_days ?? (Array.isArray(session.preferences.free_days) ? session.preferences.free_days as string[] : []);
        let courses;
        try {
          courses = courseIds.length ? await (session.input.fetchSchedule ?? fetchScheduleFromBidit)(courseIds, term.semester) : [];
        } catch {
          return { accepted: false, reason: 'The timetable source (bid-it) is unavailable right now; say the timetable could not be checked.' };
        }
        const result = checkTimetable(courses, freeDays);
        const label = (id: string) => `${nameOf(session, id) ?? id} (${id})`;
        return {
          semester_id: args.semester_id,
          term,
          source: 'bid-it (unofficial; currently published timetables only)',
          free_days_requested: freeDays,
          feasible: result.feasible,
          // valid | partial (built around a chosen group that still collides) | infeasible | unknown
          status: timetableStatus(result),
          days_used: result.daysUsed,
          free_days_kept: result.feasible ? WEEK_DAYS.filter((day) => !result.daysUsed.includes(day)) : [],
          selection: result.selection.map((item) => ({
            course: label(item.courseId), kind: item.kind, mode: item.mode, group: item.groupId, group_label: item.groupLabel,
            meetings: item.slots.map((slot) => `${slot.day} ${slot.start}-${slot.end}`),
          })),
          courses_without_timetable_data: result.unknownCourseIds.map(label),
          conflicting_course_pairs: result.conflictingCoursePairs.map(([a, b]) => [label(a), label(b)]),
          courses_blocking_free_days: result.coursesBlockingFreeDays.map(label),
        };
      }),
    }),

    tool({
      name: 'ask_student',
      description: 'Ask the student ONE focused question and end your turn. Use question_id when asking for one of the standard facts so the UI shows the right input.',
      parameters: z.object({
        question_he: z.string().trim().min(1).max(400),
        options_he: z.array(z.string().trim().min(1).max(160)).max(5).describe('2-5 suggested answers, or empty for free text'),
        question_id: z.enum(['completed_courses', 'current_courses', 'excluded_courses', 'max_weekly_hours', 'track_or_focus', 'degree_year']).nullable(),
        asks_preferred_courses: z.boolean().nullable()
          .describe('true when the question (also) asks which courses the student would like included in the plan'),
      }),
      execute: observed('ask_student', (session, args: { question_he: string; options_he: string[]; question_id: ClarificationQuestionId | null; asks_preferred_courses?: boolean | null }) => {
        const preferredKnown = session.preferredCoursesKnown();
        if (args.question_id === 'excluded_courses' && session.excludedCoursesKnown()) {
          return { accepted: false, reason: `Courses to leave out are already known (recorded, or taken as none after two unanswered asks). Do not ask again.${preferredKnown ? '' : ' Ask only which courses to include (question_id null, asks_preferred_courses true).'}` };
        }
        if (args.asks_preferred_courses && preferredKnown && args.question_id !== 'excluded_courses') {
          return { accepted: false, reason: 'The student already answered which courses they would like included in this conversation. Do not ask again.' };
        }
        if (args.asks_preferred_courses && !preferredKnown) session.recordPreferredAsked();
        session.recordAsked(args.question_id ?? undefined);
        session.question = {
          questionHe: args.question_he,
          optionsHe: args.options_he,
          ...(args.question_id ? { questionId: args.question_id } : {}),
        };
        return { asked: true };
      }),
    }),

    tool({
      name: 'highlight_element',
      description: `Point at something on the student's screen while you explain: the page scrolls to it and it glows for a few seconds. target is "course:<course_id>" (a course card on the board), "catalog-course:<course_id>" (the course in the catalog list), or one of: ${UI_HIGHLIGHT_TARGETS.join(', ')}. Use it for the one or two elements your explanation is about, not for everything you mention.`,
      parameters: z.object({
        target: z.string().trim().regex(HIGHLIGHT_TARGET_PATTERN).max(160),
        label_he: z.string().trim().min(1).max(80).describe('Short Hebrew name of the element, shown on its "show me" chip'),
      }),
      execute: observed('highlight_element', (session, { target, label_he }: { target: string; label_he: string }) => {
        const courseId = /^(?:catalog-)?course:(.+)$/.exec(target)?.[1];
        if (courseId && !session.model.profiles.has(courseId)) {
          return { accepted: false, reason: 'Unknown course id — resolve it with search_courses first.' };
        }
        if (!courseId && !(UI_HIGHLIGHT_TARGETS as readonly string[]).includes(target)) {
          return { accepted: false, reason: `Unknown target. Use course:<course_id>, catalog-course:<course_id> or one of: ${UI_HIGHLIGHT_TARGETS.join(', ')}.` };
        }
        if (target.startsWith('course:') && !semesterOf(session.worker.getPlan(), courseId!) && !session.committedPlacements().has(courseId!)) {
          return { accepted: false, reason: 'That course is not on the board. Use catalog-course:<course_id> to point at it in the catalog.' };
        }
        session.emit({ type: 'ui_highlight', target, label_he });
        return { accepted: true, note: 'The element is highlighted when your reply arrives. Refer to it by its name in the text.' };
      }),
    }),

    tool({
      name: 'submit_proposal',
      description: 'Submit the current draft to the student as a proposal. It is validated first: if invalid you get the errors back and must fix the draft; if valid this ends your turn and the student sees it on their board.',
      parameters: z.object({
        summary_he: z.string().trim().min(1).max(1500).describe(
          'Hebrew summary of the plan, written as structured markdown. Use the same format as your other messages: one opening sentence, then 2–3 short "## " headings (e.g. "## שינויים עיקריים", "## עומס סמסטריאלי", "## נקודות לתשומת לב"), each followed by a "- " bullet list. Bold (**) only numbers and course names that matter. Keep it under 150 words total.'
        ),
        tradeoffs_he: z.array(z.string().trim().min(1).max(300)).max(8).describe('Requests that could not be fully honored, and why'),
        extra_hours_reason_he: z.string().trim().max(300).nullable().describe('Why the plan needs more weekly hours than the degree requires (null when it does not exceed)'),
      }),
      execute: observed('submit_proposal', (session, { summary_he, tradeoffs_he, extra_hours_reason_he }: {
        summary_he: string; tradeoffs_he: string[]; extra_hours_reason_he: string | null }) => {
        // A partial request ("year 4 only") is a hard limit: nothing new lands outside it. Checked on
        // the final draft, whatever built it, before the student can see or apply it.
        const scopeLabel = [
          ...(session.scopeYears ? [`degree year(s) ${session.scopeYears.join(', ')}`] : []),
          ...(session.scopeFromSemesterId ? [`from ${session.scopeFromSemesterId} onward`] : []),
        ].join(', ');
        const outOfScope = session.outOfScopePlacements();
        if (outOfScope.length > 0) {
          return { accepted: false,
            reason: `The student asked to plan only ${scopeLabel}, but the draft places new courses outside that scope. Remove them or move them inside the scope; if a requirement cannot be met inside the scope, say so to the student instead of placing it elsewhere.`,
            out_of_scope_placements: outOfScope.map((item) => ({ ...item, name_he: nameOf(session, item.course_id) })) };
        }
        // …and nothing the student placed outside the scope may be taken out, even when asked to remove.
        // Nothing new lands before the window either: by default the current/past
        // semester already happened; an explicit from-semester is the exact bound
        // (planning the current semester is allowed only when the student asked).
        // Checked on the final draft, like scope.
        const outOfWindow = session.outOfWindowPlacements();
        if (outOfWindow.length > 0) {
          return { accepted: false,
            reason: session.scopeFromSemesterId
              ? `The draft places new courses before ${session.scopeFromSemesterId}, the earliest semester the student asked to plan from. Move them to ${session.scopeFromSemesterId} or later; courses the student already placed earlier stay exactly where they are.`
              : 'The draft places new courses in the current or a past semester. Move them to a future semester; courses the student already placed there stay exactly where they are. If a requirement cannot be met in future semesters, say so to the student instead of placing it in the past.',
            out_of_window_placements: outOfWindow.map((item) => ({ ...item, name_he: nameOf(session, item.course_id) })) };
        }
        const outOfScopeRemoved = session.outOfScopeRemovals();
        if (outOfScopeRemoved.length > 0) {
          return { accepted: false,
            reason: `The student asked to plan only ${scopeLabel}; courses already placed outside that scope must stay exactly where they are. Put these back (add_course with their semester_id).`,
            out_of_scope_removals: outOfScopeRemoved.map((item) => ({ ...item, name_he: nameOf(session, item.course_id) })) };
        }
        const validation = validationSummary(session);
        // A committed course that breaks an availability rule stays where the student put it. The
        // proposal may still go out as PARTIAL when everything else is valid: judged with the same
        // tolerant model the search used, and always labelled as unresolved.
        const partial = !validation.valid && session.hasInvalidLockedPlacement()
          && validateCandidate(session.worker.getPlan(), session.searchModel(),
            Object.fromEntries([...session.lockedPlacements()].map(([id, homes]) => [id, homes[0]]))).valid;
        if (!validation.valid && !partial) {
          return { accepted: false, reason: 'The draft is not valid yet. Fix these issues (or explain to the student why they cannot be fixed).', validation };
        }
        // Locked placements are immutable: every committed course the student has not released must be
        // exactly where they put it. Checked on the final draft, whatever built it.
        const violated = session.lockViolations();
        if (violated.length > 0) {
          return { accepted: false,
            reason: 'The draft moves or drops courses that are locked on the student\'s committed board. Put each one back in its semester (add_course / move_course with semester_id). If a change is really needed, ask the student with ask_student and call unlock_courses only after they agree.',
            locked_courses_changed: violated.map((item) => ({ ...item, name_he: nameOf(session, item.course_id) })) };
        }
        const required = session.model.degreeRequiredHours;
        if (typeof required === 'number' && validation.degree_hours > required && !extra_hours_reason_he) {
          return { accepted: false,
            reason: `The plan reaches ${validation.degree_hours} weekly hours but the degree needs ${required}. Remove or swap electives that are not needed for any requirement (simulate_changes shows the effect), or give extra_hours_reason_he if a requirement forces the excess.`,
            degree_hours: validation.degree_hours, degree_hours_required: required };
        }
        // Open lock conflicts always reach the student, in the server's words.
        const blocking = session.lockConflicts.filter((conflict) => conflict.blocksValidity);
        const projected = session.projectedPlacements();
        session.submission = {
          summaryHe: summary_he,
          ...(projected.length ? { projectedPlacements: projected } : {}),
          tradeoffsHe: [...tradeoffs_he, ...session.lockConflicts.filter((conflict) => !conflict.blocksValidity).map((conflict) => conflict.messageHe)].slice(0, 12),
          ...(partial ? { unresolvedConflictsHe: blocking.map((conflict) => `${conflict.messageHe} אפשרויות: ${conflict.resolutionsHe.join(' / ')}.`) } : {}),
        };
        return partial
          ? { accepted: true, partial: true, note: 'Submitted as a PARTIAL plan: the student sees the unresolved conflict with the proposal. Say clearly in your reply that the plan is not fully valid, which course is the problem, and what they can decide.' }
          : { accepted: true };
      }),
    }),
  ];
}
