import type { GeneratedPlanModel } from '../../../../shared/planner/model'
import { requirementsToModel } from '../../../../shared/planner/adapters'
import type { ConversationProposal } from '../../../../shared/planner/conversation-wire'

/** Converts the conversation endpoint's wire proposal into the planner's model. */
export function conversationProposalToModel(input: ConversationProposal): GeneratedPlanModel {
  const alternatives = input.alternatives.map((alternative) => ({
    candidateId: alternative.candidate_id,
    normalizedIdentity: alternative.normalized_identity,
    recommended: alternative.recommended,
    applyable: alternative.applyable,
    semesters: alternative.semesters.map((semester) => ({
      semesterId: semester.semester_id,
      courseIds: [...semester.course_ids],
    })),
    constraintFingerprint: alternative.constraint_fingerprint,
    profileVersion: alternative.profile_version,
    snapshotId: alternative.snapshot_id,
    nonDominated: alternative.non_dominated,
    composedUtility: alternative.composed_utility,
    objectiveScores: alternative.objective_scores.map((score) => ({
      objectiveId: score.objective_id,
      normalized: score.normalized,
    })),
    labelHe: alternative.label_he,
    differencesHe: [...alternative.differences_he],
    ...(alternative.differences ? {
      differences: alternative.differences.map((d) => ({
        kind: d.kind,
        textHe: d.text_he,
        ...(d.course_ids ? { courseIds: [...d.course_ids] } : {}),
      })),
    } : {}),
    workload: {
      peakHours: alternative.workload.peak_hours,
      totalHours: alternative.workload.total_hours,
      activePeriods: alternative.workload.active_periods,
      ...(alternative.workload.partial
        ? { partial: true, unknownCourseIds: [...(alternative.workload.unknown_course_ids ?? [])] }
        : {}),
    },
    ...(alternative.axis_scores ? {
      axisScores: {
        grade: {
          value: alternative.axis_scores.grade.value,
          gradedHours: alternative.axis_scores.grade.graded_hours,
          totalHours: alternative.axis_scores.grade.total_hours,
          coursesWithData: alternative.axis_scores.grade.courses_with_data,
          coursesTotal: alternative.axis_scores.grade.courses_total,
        },
        market: alternative.axis_scores.market,
      },
    } : {}),
    ...(alternative.semester_loads ? {
      semesterLoads: alternative.semester_loads.map((load) => ({
        semesterId: load.semester_id, hours: load.hours, overUserCap: load.over_user_cap, overHardCap: load.over_hard_cap,
        ...(load.partial ? { partial: true } : {}),
      })),
    } : {}),
    ...(typeof alternative.degree_hours === 'number' ? { degreeHours: alternative.degree_hours } : {}),
    ...(alternative.requirements_validation
      ? { requirementsValidation: requirementsToModel(alternative.requirements_validation) } : {}),
  }))
  const selected = alternatives.find((alternative) => alternative.recommended) ?? alternatives[0]
  return {
    semesters: selected.semesters.map((semester) => ({
      semesterId: semester.semesterId,
      courseIds: [...semester.courseIds],
    })),
    moves: [],
    warningsHe: [],
    errors: [],
    blocked: false,
    agentOutcome: 'proposal',
    applyEligible: selected.applyable,
    profileVersion: input.profile_version,
    proposal: {
      proposalId: input.proposal_id,
      candidateIds: [...input.candidate_ids],
      recommendedCandidateId: input.recommended_candidate_id,
      baseBoardVersion: input.base_board_version,
      profileVersion: input.profile_version,
      academicStatusDigest: input.academic_status_digest,
      expiresAt: input.expires_at,
    },
    alternatives,
    ...(input.unresolved_conflicts_he?.length ? { unresolvedConflictsHe: [...input.unresolved_conflicts_he] } : {}),
    ...(input.projected_placements?.length ? { projectedPlacements: input.projected_placements.map((item) => ({ courseId: item.course_id, semesterId: item.semester_id, status: item.status })) } : {}),
  }
}
