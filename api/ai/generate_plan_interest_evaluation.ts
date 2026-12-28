/**
 * generate-plan interest-evaluation helper — the pure, additive bridge that
 * turns a generated PlanProposal's semesters + an (opt-in) request-supplied
 * AcademicInterestProfile into an AcademicInterestEvaluationResult.
 *
 * It changes nothing about how the plan is generated: it reads the already-
 * produced proposal semesters, resolves topic profiles for the planned courses
 * via the full-catalog static resolver, and delegates to the existing,
 * unmodified evaluateAcademicInterestFit. No LLM, no Supabase, no plan mutation,
 * no ranking involvement.
 *
 * Topic-profile catalogs exist for the ME, EE, CS and IE bases. Selection is
 * by the registry entry's `base`, not by program-id string matching: a known
 * program with no seeded catalog and an unknown explicit program id resolve
 * against an empty catalog — every course unmatched (honest, no crash, no
 * fabrication), never silently scored with another program's catalog. A
 * missing program id keeps the historical ME default, because existing
 * callers that omit it plan ME boards.
 */

import { normalizeAcademicInterestProfile } from './academic_interest_profile';
import type { RawAcademicInterestProfile } from './academic_interest_profile';
import { evaluateAcademicInterestFit } from './academic_interest_evaluation';
import type { AcademicInterestEvaluationResult } from './academic_interest_evaluation';
import { createMechanicalEngineering2027Resolver, createElectricalEngineering2027Resolver, createComputerScience2027Resolver, createIndustrialEngineering2027Resolver } from './course_topic_profiles_static';
import { createStaticCourseTopicProfileResolver } from './course_topic_profile_resolver';
import { getProgramEntry } from '../../shared/programs';
import type { TopicId } from './course_topics';
import { areasForTopicIds } from './focus_topic_objective';

export interface ProposalSemester {
  semester_id: string;
  course_ids: string[];
}

/** Flatten proposal semesters into the planned course-id list, order preserved, never reordered. */
export function extractPlannedCourseIds(semesters: ProposalSemester[]): string[] {
  const out: string[] = [];
  for (const sem of semesters ?? []) {
    for (const id of sem?.course_ids ?? []) {
      if (typeof id === 'string') out.push(id);
    }
  }
  return out;
}

/**
 * Select the topic-profile resolver for the program being planned, by registry
 * base. ME bases (incl. the biomedical track) and a missing program id use the
 * ME catalog — byte-identical to the historical behavior; EE/CS/IE use their
 * own catalogs (CS/IE scoped to their registry capabilities); any other known
 * base or unknown explicit id gets an empty catalog instead of another
 * program's.
 */
function resolverForProgram(programId?: string | null) {
  if (!programId) return createMechanicalEngineering2027Resolver();
  const base = getProgramEntry(programId)?.base;
  if (base?.startsWith('mechanical_engineering')) return createMechanicalEngineering2027Resolver();
  if (base === 'electrical_engineering') return createElectricalEngineering2027Resolver();
  if (base === 'computer_science') return createComputerScience2027Resolver();
  if (base === 'industrial_engineering') return createIndustrialEngineering2027Resolver();
  return createStaticCourseTopicProfileResolver({});
}

/**
 * Build a per-course soft fit score from the static topic profiles, grounded in
 * the confirmed topicIds (from a `prefer_topic_alignment` objective). Scores each
 * catalog course by summing the weights of matching AcademicFocusArea entries in
 * its CourseTopicProfile. Returns undefined when topicIds is empty, no courses
 * are on the board, or none score above zero — the planner is byte-identical
 * to the no-fit case in all such scenarios.
 */
export function buildCourseFitByIdFromTopicProfiles(
  board: unknown,
  topicIds: ReadonlyArray<TopicId>,
  programId?: string | null,
): Map<string, number> | undefined {
  if (!topicIds.length) return undefined;

  const requestedAreas = areasForTopicIds(topicIds);
  if (!requestedAreas.size) return undefined;

  const boardAny = board as Record<string, unknown> | null | undefined;
  const courseIds: string[] = [];
  const seen = new Set<string>();
  const addId = (c: unknown) => {
    const id = (c as Record<string, unknown> | null | undefined)?.course_id;
    if (typeof id === 'string' && id && !seen.has(id)) { seen.add(id); courseIds.push(id); }
  };
  for (const s of (boardAny?.semesters as unknown[]) ?? []) {
    for (const c of (s as Record<string, unknown> | null | undefined)?.courses as unknown[] ?? []) addId(c);
  }
  for (const c of ((boardAny?.metadata as Record<string, unknown> | null | undefined)?.program_repository_courses as unknown[]) ?? []) addId(c);

  if (!courseIds.length) return undefined;

  const resolver = resolverForProgram(programId);
  const { profilesByCourseId } = resolver.resolveCourseTopicProfiles(courseIds);

  const fitById = new Map<string, number>();
  for (const [courseId, profile] of Object.entries(profilesByCourseId)) {
    let score = 0;
    for (const tw of profile.topics) {
      if (requestedAreas.has(tw.area)) score += tw.weight;
    }
    if (score > 0) fitById.set(courseId, score);
  }
  return fitById.size ? fitById : undefined;
}

/**
 * Build the additive interest evaluation for a generated plan. `rawProfile` is
 * the untrusted request-supplied profile — normalized through the existing
 * total/safe helper (unknown areas dropped, weights clamped), so a missing or
 * garbage profile deterministically yields hasMeaningfulAcademicInterests=false.
 */
export function buildGeneratePlanInterestEvaluation(
  semesters: ProposalSemester[],
  rawProfile: unknown,
  programId?: string | null,
): AcademicInterestEvaluationResult {
  const academicInterestProfile = normalizeAcademicInterestProfile(
    (rawProfile ?? {}) as RawAcademicInterestProfile,
  );
  const plannedCourseIds = extractPlannedCourseIds(semesters);
  const resolver = resolverForProgram(programId);
  const { profilesByCourseId } = resolver.resolveCourseTopicProfiles(plannedCourseIds);

  return evaluateAcademicInterestFit({
    academicInterestProfile,
    courseTopicProfilesByCourseId: profilesByCourseId,
    plannedCourseIds,
  });
}

/**
 * Opt-in review-only draft counterpart to the live evaluation above. Reuses
 * its exact proposal flattening boundary, but returns source-labelled
 * evidence rather than numeric academic-interest fit. No live caller opts in
 * and the ordinary evaluation/score functions remain unchanged.
 */
export { scopedDraftInterestChoices } from './scoped_draft_interest';
import { resolveScopedDraftInterest } from './scoped_draft_interest';

export function buildScopedDraftInterestEvaluation(
  semesters: ProposalSemester[],
  rawProfile: unknown,
  programId: string,
) {
  return resolveScopedDraftInterest(programId, rawProfile, extractPlannedCourseIds(semesters));
}
