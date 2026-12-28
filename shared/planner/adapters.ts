/**
 * ADAPTERS — wire payload → canonical model. Lossless; half-hour conversion is
 * exact (throws on unsupported precision, never rounds). Runtime-neutral.
 */
import { readBoardDegreeAmountReview, type DegreeAmountReview } from './degree_amount_review';
import { boardResponseSchema, generatePlanResponseSchema } from './wire';
import type { RawRequirementsValidation } from './wire';
import { toHalfHours, catalogRevision, normalizeCourseId } from './model';
import type { BoardModel, BoardCourseModel, BoardRequirementsModel, GeneratedPlanModel } from './model';

/** Raw course shape shared by placed courses and program_repository_courses. */
type RawCourse = {
  course_id: string;
  name_he?: string | null;
  weekly_hours?: number | null;
  course_type?: string;
  is_mandatory?: boolean;
  offered_semesters?: string[] | null;
  effective_allowed_semesters?: string[] | null;
  offering_window_semesters?: string[];
  offered_in_year?: boolean | null;
  // See the matching field comment in wire.ts: repository entries ship
  // category_id, placed entries ship program_category_id — both accepted.
  category_id?: string | null;
  program_category_id?: string | null;
  placement_policy?: string;
  is_annual?: boolean;
  syllabus_url?: string | null;
};

type RawSemester = { semester_id: string; courses: RawCourse[] };

type RawBoardPayload = {
  metadata: {
    board_data_version: string;
    program_repository_courses?: RawCourse[];
    program_requirements_validation?: RawRequirementsValidation;
    program_requirements_categories?: { categories?: Array<{ category_id: string; is_core?: boolean }> };
  };
  semesters: RawSemester[];
};

/**
 * Board data encodes a legal-semester "half" two ways: a full semester id
 * ("year_3_semester_a") or a bare offering code ("A"/"B", case-insensitive,
 * or Hebrew "א"/"ב") meaning "that half of ANY year in this board". Expand
 * bare codes against the board's own known semester ids so downstream
 * movable/drop-target checks (which compare against full ids) work. Mirrors
 * the legacy normalizeLegalSemesterIdsLocal (the retired single-file planner).
 */
function normalizeSemesterIds(raw: string[], knownSemesterIds: string[]): string[] {
  const knownSet = new Set(knownSemesterIds);
  // Expansion order is deterministic (sorted), independent of the board's own
  // semester array order, so a course's expanded ids come out year-ascending.
  const sortedKnown = [...knownSemesterIds].sort();
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (id: string) => { if (!seen.has(id)) { seen.add(id); out.push(id); } };
  for (const tok of raw) {
    if (tok == null) continue;
    const s = String(tok).trim();
    if (!s) continue;
    if (knownSet.has(s)) { push(s); continue; }
    const low = s.toLowerCase();
    let half: '_semester_a' | '_semester_b' | null = null;
    if (low === 'a' || s === 'א') half = '_semester_a';
    else if (low === 'b' || s === 'ב') half = '_semester_b';
    if (!half) continue; // unknown token — can never match a real placement
    for (const id of sortedKnown) if (id.endsWith(half)) push(id);
  }
  return out;
}

/**
 * An empty offering list means "unknown" (no movement restriction, matching the
 * solver's getLegalSemesters) unless the course is verified as not offered this year.
 */
function offeredSemestersField(c: RawCourse, knownSemesterIds: string[]): { offeredSemesters?: string[] } {
  if (c.offering_window_semesters) {
    return { offeredSemesters: normalizeSemesterIds(c.offering_window_semesters, knownSemesterIds) };
  }
  const raw = c.effective_allowed_semesters ?? c.offered_semesters;
  if (c.offered_in_year === false) return { offeredSemesters: [] };
  if (raw == null || raw.length === 0) return {};
  return { offeredSemesters: normalizeSemesterIds(raw, knownSemesterIds) };
}

/** Map one raw course (from either source) to the canonical model. Half-hour exact. */
function courseToModel(c: RawCourse, knownSemesterIds: string[]): BoardCourseModel {
  return {
    courseId: normalizeCourseId(c.course_id),
    nameHe: c.name_he ?? '',
    halfHours: c.weekly_hours == null ? null : toHalfHours(c.weekly_hours),
    courseType: c.course_type ?? '',
    isMandatory: c.is_mandatory ?? false,
    // A full effective restriction records the program/policy result for this
    // exact planning horizon. It must override a bare A/B offering code,
    // which otherwise means that half in every year and would advertise an
    // impossible cross-year move in the UI.
    ...offeredSemestersField(c, knownSemesterIds),
    ...((c.category_id ?? c.program_category_id) != null
      ? { programCategoryId: (c.category_id ?? c.program_category_id) as string }
      : {}),
    ...(c.placement_policy != null ? { placementPolicy: c.placement_policy } : {}),
    ...(c.is_annual != null ? { isAnnual: c.is_annual } : {}),
    ...(c.syllabus_url ? { syllabusUrl: c.syllabus_url } : {}),
  };
}

export function requirementsToModel(
  v: RawRequirementsValidation,
  /** category_id → is_core from the board block, for snapshots shipped before category_results carried it. */
  coreByCategoryId?: Readonly<Record<string, boolean>>,
  sourceReview?: DegreeAmountReview,
): BoardRequirementsModel {
  const review = sourceReview ?? v.degree_amount_review;
  return {
    valid: v.valid && !review,
    ...(review ? { degreeAmountReview: review } : {}),
    totalRequiredHours: v.total_required_hours,
    plannedHours: v.planned_hours,
    remainingHours: v.remaining_hours,
    coreCoursesTotalMin: v.core_courses_total_min ?? 0,
    coreCoursesSelected: v.core_courses_selected ?? 0,
    coreCoursesSatisfied: v.core_courses_satisfied ?? true,
    categories: [...(v.category_results ?? []).map((c: {
      category_id: string;
      name_he: string;
      min_courses: number;
      is_core?: boolean;
      selected_count: number;
      satisfied: boolean;
      missing_count: number;
      selected_courses?: string[];
    }) => ({
      categoryId: c.category_id,
      nameHe: c.name_he,
      minCourses: c.min_courses,
      ...((c.is_core ?? coreByCategoryId?.[c.category_id]) != null
        ? { isCore: c.is_core ?? coreByCategoryId?.[c.category_id] }
        : {}),
      selectedCount: c.selected_count,
      satisfied: c.satisfied,
      missingCount: c.missing_count,
      selectedCourseIds: c.selected_courses ?? [],
    })), ...(v.group_results ?? []).map(g => ({
      categoryId: `group:${g.group}`, nameHe: g.group === 'track' ? 'קורסי מסלול' : g.group,
      minCourses: g.min_courses, selectedCount: g.selected_count, satisfied: g.satisfied,
      missingCount: g.missing_count, selectedCourseIds: g.selected_courses,
    }))],
    warnings: v.warnings ?? [],
  };
}

/** Parse + map a raw /api/board response into the canonical BoardModel + catalog. */
export function boardResponseToModel(raw: unknown): BoardModel {
  const parsed = boardResponseSchema.parse(raw) as RawBoardPayload;
  const knownSemesterIds = parsed.semesters.map((s) => s.semester_id);

  const semesters = parsed.semesters.map((s) => ({
    semesterId: s.semester_id,
    courses: s.courses.map((c) => courseToModel(c, knownSemesterIds)),
  }));

  // courseCatalog = placed ∪ program_repository_courses, keyed by normalized id.
  // Order-independent merge: within a source, the last occurrence wins; across
  // sources the REPOSITORY entry is authoritative for shared fields, while the
  // placement-only `courseType` (repo entries carry none) is retained.
  const placedIndex: Record<string, BoardCourseModel> = {};
  for (const s of parsed.semesters) {
    for (const c of s.courses) placedIndex[normalizeCourseId(c.course_id)] = courseToModel(c, knownSemesterIds);
  }
  const repoIndex: Record<string, BoardCourseModel> = {};
  for (const c of parsed.metadata.program_repository_courses ?? []) {
    repoIndex[normalizeCourseId(c.course_id)] = courseToModel(c, knownSemesterIds);
  }
  const courseCatalog: Record<string, BoardCourseModel> = {};
  for (const id of new Set([...Object.keys(placedIndex), ...Object.keys(repoIndex)])) {
    const placed = placedIndex[id];
    const repo = repoIndex[id];
    courseCatalog[id] =
      repo && placed ? { ...repo, courseType: repo.courseType || placed.courseType } : repo ?? placed;
  }

  return {
    catalogRevision: catalogRevision(parsed.metadata.board_data_version),
    semesters,
    courseCatalog,
    ...(parsed.metadata.program_requirements_validation
      ? { requirementsValidation: requirementsToModel(
          parsed.metadata.program_requirements_validation,
          Object.fromEntries((parsed.metadata.program_requirements_categories?.categories ?? [])
            .filter((c) => typeof c.is_core === 'boolean')
            .map((c) => [c.category_id, c.is_core as boolean])),
          readBoardDegreeAmountReview(parsed.metadata),
        ) }
      : {}),
  };
}

/** Parse + map a raw /api/ai/generate-plan response into the canonical model. */
export function generatePlanResponseToModel(raw: unknown): GeneratedPlanModel {
  const p = generatePlanResponseSchema.parse(raw);
  return {
    semesters: p.semesters.map((s: { semester_id: string; course_ids: string[] }) => ({ semesterId: s.semester_id, courseIds: s.course_ids })),
    moves: p.moves.map((m: { course_id: string; from: string | null; to: string }) => ({ courseId: m.course_id, from: m.from, to: m.to })),
    warningsHe: p.warnings_he,
    errors: p.errors,
    blocked: p.blocked,
    ...(p.intentOutcome ? { intentOutcome: p.intentOutcome } : {}),
    // Opt-in AcademicDecisionAgent path only (default-off). Absent on the legacy
    // response → both stay undefined and Apply gating is unchanged.
    ...(p.academicDecision?.outcome ? { agentOutcome: p.academicDecision.outcome } : {}),
    ...(typeof p.academicDecision?.applyEligible === 'boolean'
      ? { applyEligible: p.academicDecision.applyEligible }
      : {}),
    ...(typeof p.academicDecision?.profileVersion === 'number'
      ? { profileVersion: p.academicDecision.profileVersion }
      : {}),
    // S1 — carried through verbatim; it is the only handle Apply may use.
    ...(p.academicDecision?.proposal ? { proposal: p.academicDecision.proposal } : {}),
    ...(typeof p.academicDecision?.candidates?.hasMeaningfulAlternatives === 'boolean'
      ? { balanceAlternativesMaterial: p.academicDecision.candidates.hasMeaningfulAlternatives }
      : {}),
    ...(p.academicDecision?.candidates?.evidence?.groundedQuestionImpact
      ? { groundedQuestionImpact: p.academicDecision.candidates.evidence.groundedQuestionImpact }
      : {}),
    ...(p.academicDecision?.candidates?.alternatives?.length
      ? { alternatives: p.academicDecision.candidates.alternatives }
      : {}),
    ...(p.academicDecision?.candidates?.groundedComposition
      ? { groundedComposition: p.academicDecision.candidates.groundedComposition }
      : {}),
    // C5 — carried through verbatim, for the same reason: the browser must not
    // recompute whether a priority question is worth asking.
    ...(p.academicDecision?.candidates?.evidence?.priorityQuestionImpact
      ? { priorityQuestionImpact: p.academicDecision.candidates.evidence.priorityQuestionImpact }
      : {}),
    // W1 — carried through verbatim. The UI never reconstructs impact from the
    // proposal or the explanation text; this is the only source.
    ...(p.academicDecision?.candidates?.evidence?.topicQuestionImpact
      ? { topicQuestionImpact: p.academicDecision.candidates.evidence.topicQuestionImpact }
      : {}),
    ...(typeof p.academicDecision?.candidates?.groundedExplanationHe === 'string' &&
    p.academicDecision.candidates.groundedExplanationHe.length > 0
      ? { groundedExplanationHe: p.academicDecision.candidates.groundedExplanationHe }
      : {}),
    ...(Array.isArray(p.academicDecision?.candidates?.groundedSources) && p.academicDecision.candidates.groundedSources.length
      ? { groundedSources: p.academicDecision.candidates.groundedSources }
      : {}),
    ...(typeof p.academicDecision?.candidates?.evidence?.groundedObjective === 'string'
      ? { groundedObjective: p.academicDecision.candidates.evidence.groundedObjective }
      : {}),
    // Coverage is disclosure only; emitted just when the server reported real
    // counts, so a partial payload never becomes a fabricated "0 of 0".
    ...(typeof p.academicDecision?.candidates?.evidence?.coveredCourseCount === 'number' &&
    typeof p.academicDecision?.candidates?.evidence?.requestedCourseCount === 'number'
      ? { groundedCoverage: {
            coveredCourseCount: p.academicDecision.candidates.evidence.coveredCourseCount,
            requestedCourseCount: p.academicDecision.candidates.evidence.requestedCourseCount,
            unknownCourseIds: p.academicDecision.candidates.evidence.unknownFeatureCourseIds ?? [],
          } }
      : {}),
    ...(p.academicDecision?.structuredClarification
      ? { agentClarificationItems: mapClarificationItems(p.academicDecision.structuredClarification.items) }
      : {}),
    ...(p.academicDecision?.validationFindings
      ? { agentValidationFindings: mapValidationFindings(p.academicDecision.validationFindings) }
      : {}),
  };
}

function mapClarificationItems(items: Array<Record<string, unknown>>): GeneratedPlanModel['agentClarificationItems'] {
  return items.map((i) => ({
    reasonCode: String(i.reasonCode ?? ''),
    kind: (i.kind === 'authoritative_conflict' ? 'authoritative_conflict' : 'answerable_preference'),
    messageHe: String(i.message_he ?? ''),
    answerable: i.answerable === true,
    applyBlocked: i.applyBlocked === true,
    ...(Array.isArray(i.courseIds) ? { courseIds: i.courseIds.map(String) } : {}),
    ...(typeof i.answerType === 'string' ? { answerType: i.answerType } : {}),
    ...(i.provenance !== undefined ? { provenance: i.provenance as never } : {}),
    ...(typeof i.detail === 'string' ? { detail: i.detail } : {}),
  }));
}

function mapValidationFindings(findings: Array<Record<string, unknown>>): GeneratedPlanModel['agentValidationFindings'] {
  return findings.map((f) => ({
    code: String(f.code ?? ''),
    courseId: String(f.courseId ?? ''),
    messageHe: String(f.message_he ?? ''),
    detail: String(f.detail ?? ''),
    provenance: (f.provenance ?? null) as never,
  }));
}
