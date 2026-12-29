import { createConversationHandler } from '../../api/ai/conversation'
import { conversationResponseSchema } from '../../shared/planner/conversation-wire'
import type { ConversationProposal } from '../../shared/planner/conversation-wire'
import { PlannerStorageError, academicStatusDigest, preferenceDigest } from '../../api/ai/apply_runtime'
import type { AcademicDecisionAgentRun } from '../../api/ai/academic_decision_integration'

function response() {
  const res: any = {
    statusCode: 200,
    body: undefined,
    headers: {} as Record<string, unknown>,
    status(code: number) { this.statusCode = code; return this },
    json(body: unknown) { this.body = body; return this },
    setHeader(name: string, value: unknown) { this.headers[name] = value },
    getHeader(name: string) { return this.headers[name] },
  }
  return res
}

const validBody = {
  program_id: 'mechanical_engineering_2027',
  session_token: '5dbda0de-bfa7-4f38-9f45-2f13ae81e267',
  board_version: null,
  academic_status_digest: 'as_4',
  preference_digest: 'pref_4',
  transcript: [{ role: 'user', text: 'בנה לי חלופה מאוזנת' }],
}

test('conversation endpoint allows POST only', async () => {
  const handler = createConversationHandler({ resolveModel: () => null })
  const res = response()
  await handler({ method: 'PUT' } as any, res)
  expect(res.statusCode).toBe(405)
  expect(res.body).toEqual(expect.objectContaining({ code: 'METHOD_NOT_ALLOWED' }))
})

test('conversation endpoint rejects untrusted board and tool payloads', async () => {
  const handler = createConversationHandler({ resolveModel: () => null })
  const res = response()
  await handler({ method: 'POST', body: { ...validBody, committed_board: { semesters: [] } } } as any, res)
  expect(res.statusCode).toBe(400)
  expect(res.body).toEqual(expect.objectContaining({ code: 'INVALID_REQUEST' }))
})

test('missing model fails closed with typed assistant unavailability', async () => {
  const handler = createConversationHandler({ resolveModel: () => null })
  const res = response()
  await handler({ method: 'POST', body: validBody } as any, res)
  expect(res.statusCode).toBe(503)
  expect(res.body).toEqual({
    outcome: 'assistant_unavailable',
    message_he: 'העוזר האקדמי אינו זמין כרגע.',
    events: [{ type: 'assistant_unavailable', message_he: 'העוזר האקדמי אינו זמין כרגע.' }],
  })
  // The client must read it as a typed outcome, not a failed send.
  expect(conversationResponseSchema.safeParse(res.body).success).toBe(true)
})

test('a board edited mid-conversation is read live, and the proposal is pinned to the live version', async () => {
  const preferences = { max_weekly_hours: 22, disallowed_course_ids: [] }
  const putProposal = jest.fn(async (record: any) => record)
  const runAgent = jest.fn(async () => ({
    outcome: 'proposal',
    messageHe: 'הכנתי חלופה חוקית.',
    summaryHe: '',
    tradeoffsHe: [],
    events: [{ type: 'assistant_message', text_he: 'הכנתי חלופה חוקית.' }],
    draftPlan: { semesters: { semester_a: ['COURSE-1'] } },
    validation: { valid: true },
  } as any))
  const handler = createConversationHandler({
    resolveModel: () => ({ model: {} as any, name: 'test-model' } as any),
    // The student moved a course since the conversation started: server is at bv_2.
    loadBoard: async () => ({
      ownerId: 'server-owner', programId: validBody.program_id, version: 'bv_2',
      semesters: [{ semesterId: 'semester_a', courseIds: ['COURSE-LIVE'] }], updatedAt: 1,
    } as any),
    loadAcademicContext: async () => ({
      ownerId: 'server-owner', programId: validBody.program_id,
      digest: validBody.academic_status_digest,
      personalStatus: { completed: [], completed_knowledge: { status: 'known', provenance: 'explicit_user' } },
      planContext: {}, preferences, updatedAt: 1,
    }),
    loadProgramBoard: () => ({ semesters: [], metadata: {} }),
    runAgent,
    putProposal,
  })
  const res = response()
  await handler({
    method: 'POST', headers: { cookie: `syllo_owner=${'x'.repeat(43)}` },
    body: { ...validBody, board_version: 'bv_1', preference_digest: preferenceDigest(preferences) },
  } as any, res)

  expect(res.statusCode).toBe(200)
  expect(res.body).toEqual(expect.objectContaining({ outcome: 'proposal' }))
  // The agent planned against the live board, not the client's stale view.
  expect(JSON.stringify((runAgent.mock.calls as any)[0][0])).toContain('COURSE-LIVE')
  // Apply-plan compares against bv_2, so a later edit still invalidates this proposal.
  expect(putProposal.mock.calls[0][0]).toEqual(expect.objectContaining({ baseBoardVersion: 'bv_2' }))
})

test('configured conversation rejects a stale academic status digest', async () => {
  const handler = createConversationHandler({
    resolveModel: () => ({ model: {} as any, name: 'test-model' } as any),
    loadBoard: async () => null,
    loadAcademicContext: async () => ({
      ownerId: 'server-owner', programId: validBody.program_id,
      digest: 'as_server', personalStatus: {}, planContext: {}, preferences: {}, updatedAt: 1,
    }),
  })
  const res = response()
  await handler({
    method: 'POST', headers: { cookie: `syllo_owner=${'x'.repeat(43)}` }, body: validBody,
  } as any, res)

  expect(res.statusCode).toBe(409)
  expect(res.body).toEqual(expect.objectContaining({ code: 'ACADEMIC_CONTEXT_CONFLICT' }))
})

test('conversation redacts planner storage failures', async () => {
  const handler = createConversationHandler({
    resolveModel: () => ({ model: {} as any, name: 'test-model' } as any),
    loadBoard: async () => { throw new PlannerStorageError('PLANNER_STORAGE_UNAVAILABLE') },
  })
  const res = response()
  await handler({
    method: 'POST', headers: { cookie: `syllo_owner=${'x'.repeat(43)}` }, body: validBody,
  } as any, res)

  expect(res.statusCode).toBe(503)
  expect(res.body).toEqual({
    ok: false,
    code: 'PLANNER_STORAGE_UNAVAILABLE',
    message_he: 'אחסון התכנון אינו זמין כרגע. נא לנסות שוב מאוחר יותר.',
  })
})

test('configured conversation rejects stale planning preferences', async () => {
  const preferences = { max_weekly_hours: 22, avoid_days: ['friday'] }
  const handler = createConversationHandler({
    resolveModel: () => ({ model: {} as any, name: 'test-model' } as any),
    loadBoard: async () => null,
    loadAcademicContext: async () => ({
      ownerId: 'server-owner', programId: validBody.program_id,
      digest: validBody.academic_status_digest,
      personalStatus: {}, planContext: {}, preferences, updatedAt: 1,
    }),
  })
  const res = response()
  await handler({
    method: 'POST', headers: { cookie: `syllo_owner=${'x'.repeat(43)}` },
    body: { ...validBody, preference_digest: preferenceDigest({ max_weekly_hours: 18 }) },
  } as any, res)

  expect(res.statusCode).toBe(409)
  expect(res.body).toEqual(expect.objectContaining({ code: 'PREFERENCE_CONTEXT_CONFLICT' }))
})

test('configured conversation fails closed when the authoritative program universe is unavailable', async () => {
  const preferences = { max_weekly_hours: 22 }
  const handler = createConversationHandler({
    resolveModel: () => ({ model: {} as any, name: 'test-model' } as any),
    loadBoard: async () => null,
    loadAcademicContext: async () => ({
      ownerId: 'server-owner', programId: validBody.program_id,
      digest: validBody.academic_status_digest,
      personalStatus: {}, planContext: {}, preferences, updatedAt: 1,
    }),
    loadProgramBoard: () => null,
  })
  const res = response()
  await handler({
    method: 'POST', headers: { cookie: `syllo_owner=${'x'.repeat(43)}` },
    body: { ...validBody, preference_digest: preferenceDigest(preferences) },
  } as any, res)

  expect(res.statusCode).toBe(503)
  expect(res.body).toEqual(expect.objectContaining({ code: 'NO_PROGRAM_UNIVERSE' }))
})

test('configured conversation returns a server-owned proposal receipt after the injected agent succeeds', async () => {
  const preferences = { max_weekly_hours: 22, disallowed_course_ids: [] }
  const putProposal = jest.fn(async (record: any) => record)
  const handler = createConversationHandler({
    resolveModel: () => ({ model: {} as any, name: 'test-model' } as any),
    loadBoard: async () => null,
    loadAcademicContext: async () => ({
      ownerId: 'server-owner', programId: validBody.program_id,
      digest: validBody.academic_status_digest,
      personalStatus: { completed: [], completed_knowledge: { status: 'known', provenance: 'explicit_user' } },
      planContext: {}, preferences, updatedAt: 1,
    }),
    loadProgramBoard: () => ({ semesters: [], metadata: {} }),
    runAgent: async () => ({
      outcome: 'proposal',
      messageHe: 'הכנתי חלופה חוקית.',
      summaryHe: '',
      tradeoffsHe: [],
      events: [{ type: 'assistant_message', text_he: 'הכנתי חלופה חוקית.' }],
      draftPlan: { semesters: { semester_a: ['COURSE-1'] } },
      validation: { valid: true },
    } as any),
    putProposal,
  })
  const res = response()

  await handler({
    method: 'POST', headers: { cookie: `syllo_owner=${'x'.repeat(43)}` },
    body: { ...validBody, preference_digest: preferenceDigest(preferences) },
  } as any, res)

  expect(res.statusCode).toBe(200)
  expect(res.body).toEqual(expect.objectContaining({
    outcome: 'proposal',
    message_he: 'הכנתי חלופה חוקית.',
    proposal_id: expect.any(String),
  }))
  expect(res.body).not.toHaveProperty('draftPlan')
  expect(res.body.events).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: 'alternatives_ready', candidate_ids: expect.any(Array) }),
  ]))
  expect(putProposal).toHaveBeenCalledTimes(1)
  expect(putProposal.mock.calls[0][0]).toEqual(expect.objectContaining({
    ownerId: expect.any(String),
    baseBoardVersion: null,
    candidates: [expect.objectContaining({
      semesters: [{ semesterId: 'semester_a', courseIds: ['COURSE-1'] }],
      valid: true,
      applyable: true,
    })],
  }))
})

test('configured conversation runs the AcademicDecisionAgent pipeline over the authoritative board and draft', async () => {
  const preferences = { max_weekly_hours: 22, disallowed_course_ids: [] }
  const runDecisionPipeline = jest.fn(async (input: any) => ({
    orchestration: {
      engine: 'AcademicDecisionAgent',
      planningSource: 'stable-planner',
      planned: true,
      gapsDetected: 0,
    },
    clarification: { needsClarification: false, missingInputs: [], questions: [] },
    structuredClarification: { items: [], applyBlocked: false },
    grounding: { facts: [], conflicts: [] },
    validation: { findings: [], applyBlocked: false },
    input,
  } as unknown as AcademicDecisionAgentRun))
  const handler = createConversationHandler({
    resolveModel: () => ({ model: {} as any, name: 'test-model' } as any),
    loadBoard: async () => null,
    loadAcademicContext: async () => ({
      ownerId: 'server-owner', programId: validBody.program_id,
      digest: validBody.academic_status_digest,
      personalStatus: { completed: [], completed_knowledge: { status: 'known', provenance: 'explicit_user' } },
      planContext: {}, preferences, updatedAt: 1,
    }),
    loadProgramBoard: () => ({ semesters: [], metadata: {} }),
    runAgent: async () => ({
      outcome: 'proposal',
      messageHe: 'הכנתי חלופה חוקית.',
      summaryHe: '',
      tradeoffsHe: [],
      events: [{ type: 'assistant_message', text_he: 'הכנתי חלופה חוקית.' }],
      draftPlan: { semesters: { semester_a: ['COURSE-1'] } },
      validation: { valid: true },
    } as any),
    runAcademicDecisionAgent: runDecisionPipeline,
    putProposal: async (record: any) => record,
  })
  const res = response()

  await handler({
    method: 'POST', headers: { cookie: `syllo_owner=${'x'.repeat(43)}` },
    body: { ...validBody, preference_digest: preferenceDigest(preferences) },
  } as any, res)

  expect(res.statusCode).toBe(200)
  expect(runDecisionPipeline).toHaveBeenCalledTimes(1)
  expect(runDecisionPipeline.mock.calls[0][0]).toEqual(expect.objectContaining({
    programId: validBody.program_id,
    finalState: { semesters: { semester_a: ['COURSE-1'] } },
  }))
  expect(res.body.academic_decision).toEqual(expect.objectContaining({
    engine: 'AcademicDecisionAgent',
    ready_to_plan: true,
    explanation: expect.objectContaining({
      summary_he: 'הטיוטה עברה אימות חוקיות והשלמת דרישות.',
      facts_he: [],
      risks_he: [],
      next_actions_he: ['אפשר לעבור על החלופה בלוח לפני ההחלה.'],
    }),
    decision: expect.objectContaining({
      outcome: 'selected',
      selected_candidate_id: expect.any(String),
      evaluated_candidate_ids: [expect.any(String)],
      alternatives_not_selected_ids: [],
      selection_basis: 'existing_deterministic_ranking',
    }),
  }))
})

test('conversation blocks an early proposal until critical academic facts are known', async () => {
  const runDecisionPipeline = jest.fn()
  const handler = createConversationHandler({
    resolveModel: () => ({ model: {} as any, name: 'test-model' } as any),
    loadBoard: async () => null,
    loadAcademicContext: async () => ({
      ownerId: 'server-owner', programId: validBody.program_id,
      digest: validBody.academic_status_digest, personalStatus: {}, planContext: {},
      preferences: { max_weekly_hours: 22 }, updatedAt: 1,
    }),
    loadProgramBoard: () => ({ semesters: [], metadata: {} }),
    runAgent: async () => ({
      outcome: 'proposal',
      messageHe: 'הכנתי חלופה מוקדם מדי.',
      summaryHe: '',
      tradeoffsHe: [],
      events: [{ type: 'assistant_message', text_he: 'הכנתי חלופה מוקדם מדי.' }],
      draftPlan: { semesters: {} },
      validation: { valid: true },
    } as any),
    runAcademicDecisionAgent: runDecisionPipeline as any,
  })
  const res = response()

  await handler({
    method: 'POST', headers: { cookie: `syllo_owner=${'x'.repeat(43)}` },
    body: { ...validBody, preference_digest: preferenceDigest({ max_weekly_hours: 22 }) },
  } as any, res)

  expect(res.statusCode).toBe(200)
  expect(res.body).toEqual(expect.objectContaining({
    outcome: 'clarification_required',
    next_action: 'ask',
    message_he: expect.stringContaining('פרטים אקדמיים'),
    academic_decision: expect.objectContaining({ ready_to_plan: false }),
  }))
  expect(res.body.events).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: 'clarification', question_he: expect.stringContaining('קורסים') }),
  ]))
  expect(runDecisionPipeline).not.toHaveBeenCalled()
})

test.each([
  ['auth_required', 401, 'AUTH_REQUIRED'],
  ['insufficient', 402, 'INSUFFICIENT_CREDITS'],
  ['unavailable', 503, 'BILLING_UNAVAILABLE'],
] as const)('a refused meter (%s) answers %i before the agent runs', async (refused, status, code) => {
  const runAgent = jest.fn()
  const handler = createConversationHandler({
    resolveModel: () => ({ model: {} as any, name: 'test-model' }),
    openMeter: async () => ({ refused }),
    runAgent: runAgent as any,
  })
  const res = response()
  await handler({ method: 'POST', headers: { cookie: `syllo_owner=${'x'.repeat(43)}` }, body: validBody } as any, res)

  expect(res.statusCode).toBe(status)
  expect(res.body).toEqual(expect.objectContaining({ ok: false, code }))
  expect(runAgent).not.toHaveBeenCalled()
})

test('preferences the agent records are persisted and returned as a context update', async () => {
  const preferences = { max_weekly_hours: 22 }
  const personalStatus = { completed: [], completed_knowledge: { status: 'known', provenance: 'explicit_user' } }
  const putAcademicContext = jest.fn(async (input: any) => ({ ...input, updatedAt: 2 }))
  const handler = createConversationHandler({
    resolveModel: () => ({ model: {} as any, name: 'test-model' }),
    loadBoard: async () => null,
    loadAcademicContext: async () => ({
      ownerId: 'server-owner', programId: validBody.program_id,
      digest: validBody.academic_status_digest, personalStatus, planContext: {}, preferences, updatedAt: 1,
    }),
    loadProgramBoard: () => ({ semesters: [], metadata: {} }),
    runAgent: async ({ session }) => {
      session.updatePreferences({ max_weekly_hours: 18 })
      return { outcome: 'conversation', messageHe: 'עדכנתי את מגבלת השעות.', events: [] }
    },
    putAcademicContext,
  })
  const res = response()
  await handler({
    method: 'POST', headers: { cookie: `syllo_owner=${'x'.repeat(43)}` },
    body: { ...validBody, preference_digest: preferenceDigest(preferences) },
  } as any, res)

  expect(res.statusCode).toBe(200)
  expect(putAcademicContext).toHaveBeenCalledWith(expect.objectContaining({ preferences: { max_weekly_hours: 18 } }))
  expect(res.body.context_update).toEqual({
    academic_status_digest: validBody.academic_status_digest,
    preference_digest: preferenceDigest({ max_weekly_hours: 18 }),
  })
})

test('the plan the agent submitted is stored as the recommended, apply-checkable candidate', async () => {
  const preferences = { max_weekly_hours: 22, disallowed_course_ids: [] }
  const putProposal = jest.fn(async (record: any) => record)
  const handler = createConversationHandler({
    resolveModel: () => ({ model: {} as any, name: 'test-model' }),
    loadBoard: async () => null,
    loadAcademicContext: async () => ({
      ownerId: 'server-owner', programId: validBody.program_id, digest: validBody.academic_status_digest,
      personalStatus: { completed: [], completed_knowledge: { status: 'known', provenance: 'explicit_user' } },
      planContext: {}, preferences, updatedAt: 1,
    }),
    loadProgramBoard: () => ({ semesters: [], metadata: {} }),
    runAgent: async () => ({
      outcome: 'proposal', messageHe: 'הכנתי חלופה חוקית.', summaryHe: '', tradeoffsHe: [], events: [],
      draftPlan: { semesters: { semester_a: ['COURSE-1'] } }, validation: { valid: true },
    } as any),
    putProposal,
  })
  const res = response()
  await handler({
    method: 'POST', headers: { cookie: `syllo_owner=${'x'.repeat(43)}` },
    body: { ...validBody, preference_digest: preferenceDigest(preferences) },
  } as any, res)

  expect(res.statusCode).toBe(200)
  const record = putProposal.mock.calls[0][0]
  const recommended = record.candidates.find((candidate: any) => candidate.recommended)
  expect(recommended.semesters).toEqual([{ semesterId: 'semester_a', courseIds: ['COURSE-1'] }])
  // Same identity + fingerprint format the apply path re-checks.
  expect(recommended.normalizedIdentity).toBe(JSON.stringify([['COURSE-1', 'semester_a']]))
  expect(record.constraintFingerprint).toMatch(/^cf_[0-9a-f]{16}$/)
  expect(record.recommendedCandidateId).toBe(recommended.candidateId)
})

test('conversation persists a structured clarification answer and returns refreshed context digests', async () => {
  const personalStatus = {
    completed: [{ course_id: '0542-2400', grade: 91 }],
    currently_taking: [{ course_id: '0542-2500', semester_id: 'semester_5' }],
    completed_knowledge: { status: 'known', provenance: 'explicit_user' },
  }
  const preferences = { max_weekly_hours: 22 }
  const putAcademicContext = jest.fn(async (input: any) => ({
    ...input,
    updatedAt: 2,
  }))
  const handler = createConversationHandler({
    resolveModel: () => ({ model: {} as any, name: 'test-model' } as any),
    loadBoard: async () => null,
    loadAcademicContext: async () => ({
      ownerId: 'server-owner', programId: validBody.program_id,
      digest: academicStatusDigest(personalStatus), personalStatus, planContext: {}, preferences, updatedAt: 1,
    }),
    loadProgramBoard: () => ({ semesters: [], metadata: {} }),
    runAgent: async () => ({
      outcome: 'conversation',
      nextAction: 'ask',
      messageHe: 'תודה, ממשיכים.',
      events: [{ type: 'assistant_message', text_he: 'תודה, ממשיכים.' }],
    } as any),
    putAcademicContext,
  })
  const res = response()

  await handler({
    method: 'POST', headers: { cookie: `syllo_owner=${'x'.repeat(43)}` },
    body: {
      ...validBody,
      academic_status_digest: academicStatusDigest(personalStatus),
      preference_digest: preferenceDigest(preferences),
      clarification_answers: [{ question_id: 'excluded_courses', value: [] }],
    },
  } as any, res)

  expect(res.statusCode).toBe(200)
  expect(putAcademicContext).toHaveBeenCalledWith(expect.objectContaining({
    personalStatus,
    preferences: { max_weekly_hours: 22, disallowed_course_ids: [] },
  }))
  expect(res.body.context_update).toEqual({
    academic_status_digest: academicStatusDigest(personalStatus),
    preference_digest: preferenceDigest({ max_weekly_hours: 22, disallowed_course_ids: [] }),
  })
})

test('each proposal alternative carries the degree requirements it would leave, recomputed by the server', async () => {
  const board = {
    semesters: [{ semester_id: 'semester_a', courses: [] }],
    metadata: {
      completed_course_ids: [],
      program_requirements_validation: { valid: false },
      program_requirements_categories: {
        total_required_hours: 10, core_courses_total_min: 1, mandatory_course_ids: [],
        categories: [{ category_id: 'core_a', name_he: 'ליבה', min_courses: 1, needs_review: false, is_core: true, course_ids: ['COURSE-1'] }],
      },
      program_repository_courses: [{ course_id: 'COURSE-1', name_he: 'קורס', weekly_hours: 3, is_mandatory: false }],
    },
  }
  const run = async (programBoard: unknown, maxWeeklyHours = 22) => {
    const preferences = { max_weekly_hours: maxWeeklyHours, disallowed_course_ids: [] }
    const handler = createConversationHandler({
      resolveModel: () => ({ model: {} as any, name: 'test-model' } as any),
      loadBoard: async () => null,
      loadAcademicContext: async () => ({
        ownerId: 'server-owner', programId: validBody.program_id, digest: validBody.academic_status_digest,
        personalStatus: { completed: [], completed_knowledge: { status: 'known', provenance: 'explicit_user' } },
        planContext: {}, preferences, updatedAt: 1,
      }),
      loadProgramBoard: () => programBoard as any,
      runAgent: async () => ({
        outcome: 'proposal', messageHe: 'הכנתי חלופה חוקית.', summaryHe: '', tradeoffsHe: [],
        events: [{ type: 'assistant_message', text_he: 'הכנתי חלופה חוקית.' }],
        draftPlan: { semesters: { semester_a: ['COURSE-1'] } }, validation: { valid: true },
      } as any),
      putProposal: jest.fn(async (record: any) => record),
    })
    const res = response()
    await handler({
      method: 'POST', headers: { cookie: `syllo_owner=${'x'.repeat(43)}` },
      body: { ...validBody, preference_digest: preferenceDigest(preferences) },
    } as any, res)
    return res
  }

  const withSnapshot = await run(board)
  expect(withSnapshot.statusCode).toBe(200)
  // The same alternative also reports its per-semester load with the server's cap verdicts.
  expect(withSnapshot.body.proposal.alternatives[0].semester_loads).toEqual([
    { semester_id: 'semester_a', hours: 3, over_user_cap: false, over_hard_cap: false },
  ])
  expect(withSnapshot.body.proposal.alternatives[0].requirements_validation).toEqual(expect.objectContaining({
    planned_hours: 3, remaining_hours: 7, core_courses_selected: 1, core_courses_satisfied: true, valid: true,
  }))

  // A student cap below the plan's load is flagged by the server, not guessed by the client.
  const overCap = await run(board, 2)
  expect(overCap.statusCode).toBe(200)
  expect(overCap.body.proposal.alternatives[0].semester_loads[0]).toEqual(
    expect.objectContaining({ semester_id: 'semester_a', hours: 3, over_user_cap: true }),
  )

  const withoutSnapshot = await run({ semesters: [], metadata: {} })
  expect(withoutSnapshot.statusCode).toBe(200)
  expect(withoutSnapshot.body.proposal.alternatives[0]).not.toHaveProperty('requirements_validation')
})

test('preview numbers use the engine basis: completed/unnamed credit is not double-counted', async () => {
  // Regression (live check 22.12.2026): a plan the engine validated at the quota
  // previewed 4 ש״ש over it, with a semester flagged over the hard cap. The wire
  // semesters re-add unmanaged committed courses (completed DONE-1) for board
  // preservation; loads and the degree total must still be computed plan-only,
  // exactly as validate_plan does. Scenario: NEW-1 added, OLD-1 removed, annual
  // ANN-1 in both semesters (degree hours once), DONE-1 completed on the board,
  // 2 unnamed שער רוח courses whose 4 ש״ש already sit in the entered prior total.
  const preferences = { max_weekly_hours: 22, disallowed_course_ids: [] }
  const board = {
    semesters: [
      { semester_id: 'semester_a', courses: [] },
      { semester_id: 'semester_b', courses: [] },
    ],
    metadata: {
      completed_course_ids: [],
      program_requirements_validation: { valid: false },
      program_requirements_categories: {
        total_required_hours: 15, core_courses_total_min: 1, mandatory_course_ids: [],
        categories: [
          { category_id: 'core_a', name_he: 'ליבה', min_courses: 1, needs_review: false, is_core: true, course_ids: ['NEW-1'] },
          { category_id: 'gateway', name_he: 'שער רוח', min_courses: 2, needs_review: false, is_core: false, course_ids: ['GATE-1', 'GATE-2'] },
        ],
      },
      program_repository_courses: [
        { course_id: 'DONE-1', name_he: 'הושלם', weekly_hours: 4, is_mandatory: false },
        { course_id: 'OLD-1', name_he: 'יוסר', weekly_hours: 5, is_mandatory: false },
        { course_id: 'NEW-1', name_he: 'חדש', weekly_hours: 3, is_mandatory: false },
        { course_id: 'ANN-1', name_he: 'שנתי', weekly_hours: 4, is_mandatory: false, is_annual: true, spans_semesters: ['semester_a', 'semester_b'] },
        { course_id: 'GATE-1', name_he: 'שער 1', weekly_hours: 2, is_mandatory: false },
        { course_id: 'GATE-2', name_he: 'שער 2', weekly_hours: 2, is_mandatory: false },
      ],
    },
  }
  const handler = createConversationHandler({
    resolveModel: () => ({ model: {} as any, name: 'test-model' } as any),
    loadBoard: async () => ({
      ownerId: 'server-owner', programId: validBody.program_id, version: 'bv_1',
      semesters: [
        { semesterId: 'semester_a', courseIds: ['DONE-1', 'OLD-1'] },
        { semesterId: 'semester_b', courseIds: [] },
      ],
      updatedAt: 1,
    } as any),
    loadAcademicContext: async () => ({
      ownerId: 'server-owner', programId: validBody.program_id,
      digest: validBody.academic_status_digest,
      personalStatus: {
        completed: [{ course_id: 'DONE-1' }],
        completed_knowledge: { status: 'known', provenance: 'explicit_user' },
      },
      // Entered prior total 8 = DONE-1 (4) + 2 unnamed שער רוח (4).
      planContext: {
        total_hours_progress: { known_completed_hours: 8 },
        completed_category_counts: { gateway: 2 },
      },
      preferences, updatedAt: 1,
    }),
    loadProgramBoard: () => board as any,
    runAgent: async () => ({
      outcome: 'proposal', messageHe: 'הכנתי חלופה.', summaryHe: '', tradeoffsHe: [],
      events: [{ type: 'assistant_message', text_he: 'הכנתי חלופה.' }],
      draftPlan: { semesters: { semester_a: ['NEW-1', 'ANN-1'], semester_b: ['ANN-1'] } },
      validation: { valid: true },
    } as any),
    putProposal: jest.fn(async (record: any) => record),
  })
  const res = response()
  await handler({
    method: 'POST', headers: { cookie: `syllo_owner=${'x'.repeat(43)}` },
    body: { ...validBody, preference_digest: preferenceDigest(preferences) },
  } as any, res)

  expect(res.statusCode).toBe(200)
  const alternative = res.body.proposal.alternatives[0]
  // Board preservation still holds: DONE-1 stays on the wire board, OLD-1 is removed.
  expect(alternative.semesters[0].course_ids).toEqual(expect.arrayContaining(['NEW-1', 'ANN-1', 'DONE-1']))
  expect(alternative.semesters[0].course_ids).not.toContain('OLD-1')
  // Load is plan-only: 3+4 in semester_a (DONE-1's 4 do not inflate it), 4 in semester_b.
  expect(alternative.semester_loads).toEqual([
    { semester_id: 'semester_a', hours: 7, over_user_cap: false, over_hard_cap: false },
    { semester_id: 'semester_b', hours: 4, over_user_cap: false, over_hard_cap: false },
  ])
  // Degree total as validated: prior 8 + placed NEW-1 3 + ANN-1 4 (once) = 15/15,
  // not planned(augmented+unnamed) + prior again.
  expect(alternative.degree_hours).toBe(15)
  expect(conversationResponseSchema.safeParse(res.body).success).toBe(true)
})

test('with Accept: application/x-ndjson, tool events and reply text stream live before the result line', async () => {
  const preferences = { max_weekly_hours: 22 }
  const handler = createConversationHandler({
    resolveModel: () => ({ model: {} as any, name: 'test-model' }),
    loadBoard: async () => null,
    loadAcademicContext: async () => ({
      ownerId: 'server-owner', programId: validBody.program_id, digest: validBody.academic_status_digest,
      personalStatus: { completed: [], completed_knowledge: { status: 'known', provenance: 'explicit_user' } },
      planContext: {}, preferences, updatedAt: 1,
    }),
    loadProgramBoard: () => ({ semesters: [], metadata: {} }),
    runAgent: async ({ session }, { onTextDelta }) => {
      session.emit({ type: 'tool_status', tool: 'get_student_context', status: 'completed' })
      await onTextDelta?.('שלום, ')
      await onTextDelta?.('מה חשוב לך?')
      return { outcome: 'conversation', messageHe: 'שלום, מה חשוב לך?', events: [...session.events] }
    },
  })
  const res = response()
  const lines: string[] = []
  res.write = (chunk: string) => { lines.push(...chunk.split('\n').filter(Boolean)); return true }
  res.end = jest.fn()
  await handler({
    method: 'POST',
    headers: { cookie: `syllo_owner=${'x'.repeat(43)}`, accept: 'application/x-ndjson' },
    body: { ...validBody, preference_digest: preferenceDigest(preferences) },
  } as any, res)

  const parsed = lines.map((line) => JSON.parse(line))
  expect(res.headers['Content-Type']).toBe('application/x-ndjson; charset=utf-8')
  expect(parsed.map((line) => line.type)).toEqual(['event', 'text_delta', 'text_delta', 'result'])
  expect(parsed[0].event).toEqual({ type: 'tool_status', tool: 'get_student_context', status: 'completed' })
  expect(parsed[3]).toEqual({ type: 'result', status: 200, body: expect.objectContaining({ outcome: 'conversation', message_he: 'שלום, מה חשוב לך?' }) })
  expect(res.end).toHaveBeenCalled()
})

test.each([false, true])('streaming metering: finalization failure=%s never delivers uncharged text', async (failFinalize) => {
  const preferences = { max_weekly_hours: 22, disallowed_course_ids: [] }
  const calls: string[] = []
  const lines: any[] = []
  const handler = createConversationHandler({
    resolveModel: () => ({ model: {} as any, name: 'test-model' }),
    openMeter: async () => ({
      funding: 'credits',
      deliver: async () => { calls.push('deliver'); if (failFinalize) throw new Error('database unavailable') },
      release: async () => { calls.push('release') },
    }) as any,
    loadBoard: async () => null,
    loadAcademicContext: async () => ({
      ownerId: 'server-owner', programId: validBody.program_id, digest: validBody.academic_status_digest,
      personalStatus: { completed: [], completed_knowledge: { status: 'known', provenance: 'explicit_user' } },
      planContext: {}, preferences, updatedAt: 1,
    }),
    loadProgramBoard: () => ({ semesters: [], metadata: {} }),
    runAgent: async (_input, { onTextDelta }) => {
      await onTextDelta?.('partial answer')
      throw new Error('provider failed after first delta')
    },
  })
  const res = response() as any
  res.write = (chunk: string) => { lines.push(...chunk.split('\n').filter(Boolean).map((line) => JSON.parse(line))); return true }
  res.end = jest.fn()
  const log = jest.spyOn(console, 'error').mockImplementation(() => {})
  await handler({
    method: 'POST', headers: { cookie: `syllo_owner=${'x'.repeat(43)}`, accept: 'application/x-ndjson' },
    body: { ...validBody, preference_digest: preferenceDigest(preferences) },
  } as any, res)
  log.mockRestore()
  expect(calls).toEqual(failFinalize ? ['deliver', 'release'] : ['deliver'])
  expect(lines.some((line) => line.type === 'text_delta')).toBe(!failFinalize)
  expect(lines.at(-1)).toMatchObject({ type: 'result', status: failFinalize ? 503 : 500 })
})

test('a leave-out question asked by the endpoint gate is counted toward the two-ask limit', async () => {
  let stored: Record<string, unknown> = { max_weekly_hours: 22 }
  const handler = createConversationHandler({
    resolveModel: () => ({ model: {} as any, name: 'test-model' }),
    loadBoard: async () => null,
    loadAcademicContext: async () => ({
      ownerId: 'server-owner', programId: validBody.program_id, digest: validBody.academic_status_digest,
      personalStatus: { completed: [], completed_knowledge: { status: 'known', provenance: 'explicit_user' } },
      planContext: {}, preferences: stored, updatedAt: 1,
    }),
    loadProgramBoard: () => ({ semesters: [], metadata: {} }),
    runAgent: async () => ({
      outcome: 'proposal', messageHe: 'הכנתי חלופה.', summaryHe: '', tradeoffsHe: [], events: [],
      draftPlan: { semesters: { semester_a: ['COURSE-1'] } }, validation: { valid: true },
    } as any),
    putProposal: async (record: any) => record,
    putAcademicContext: async (input: any) => { stored = input.preferences; return { ...input, updatedAt: 2 } },
  })
  const outcomes: string[] = []
  for (let turn = 0; turn < 3; turn++) {
    const res = response()
    await handler({
      method: 'POST', headers: { cookie: `syllo_owner=${'x'.repeat(43)}` },
      body: { ...validBody, preference_digest: preferenceDigest(stored) },
    } as any, res)
    outcomes.push(res.body.outcome)
    if (turn < 2) expect(res.body.events.at(-1)).toEqual(expect.objectContaining({ question_id: 'excluded_courses' }))
  }
  // Asked by the gate twice, then silence counts as none and the proposal goes through.
  expect(outcomes).toEqual(['clarification_required', 'clarification_required', 'proposal'])
  expect(stored).toEqual(expect.objectContaining({ __excluded_courses_asked: 2, disallowed_course_ids: [] }))
})

test('a leave-out answer recorded during the turn unblocks the proposal in that same turn', async () => {
  const preferences = { max_weekly_hours: 22 } // leave-out question still unanswered
  const run = async (answerNone: boolean) => {
    const handler = createConversationHandler({
      resolveModel: () => ({ model: {} as any, name: 'test-model' }),
      loadBoard: async () => null,
      loadAcademicContext: async () => ({
        ownerId: 'server-owner', programId: validBody.program_id, digest: validBody.academic_status_digest,
        personalStatus: { completed: [], completed_knowledge: { status: 'known', provenance: 'explicit_user' } },
        planContext: {}, preferences, updatedAt: 1,
      }),
      loadProgramBoard: () => ({ semesters: [], metadata: {} }),
      runAgent: async ({ session }) => {
        if (answerNone) session.updatePreferences({ disallowed_course_ids: [] })
        return {
          outcome: 'proposal', messageHe: 'הכנתי חלופה.', summaryHe: '', tradeoffsHe: [], events: [],
          draftPlan: { semesters: { semester_a: ['COURSE-1'] } }, validation: { valid: true },
        } as any
      },
      putProposal: async (record: any) => record,
      putAcademicContext: async (input: any) => ({ ...input, updatedAt: 2 }),
    })
    const res = response()
    await handler({
      method: 'POST', headers: { cookie: `syllo_owner=${'x'.repeat(43)}` },
      body: { ...validBody, preference_digest: preferenceDigest(preferences) },
    } as any, res)
    return res.body.outcome
  }
  expect(await run(false)).toBe('clarification_required')
  expect(await run(true)).toBe('proposal')
})

describe('a long agent run still fits the wire (many tool calls)', () => {
  const tools = ['get_course_grades', 'search_courses', 'get_offerings', 'check_prerequisites', 'build_plan'] as const
  const toolEvents = (calls: number) => Array.from({ length: calls }, (_, i) => [
    { type: 'tool_status' as const, tool: tools[i % tools.length], status: 'started' as const },
    { type: 'tool_status' as const, tool: tools[i % tools.length], status: i === calls - 1 ? 'rejected' as const : 'completed' as const },
  ]).flat()
  const preferences = { max_weekly_hours: 22, disallowed_course_ids: [] }
  const handlerWith = (runAgent: any) => createConversationHandler({
    resolveModel: () => ({ model: {} as any, name: 'test-model' } as any),
    loadBoard: async () => null,
    loadAcademicContext: async () => ({
      ownerId: 'server-owner', programId: validBody.program_id, digest: validBody.academic_status_digest,
      personalStatus: { completed: [], completed_knowledge: { status: 'known', provenance: 'explicit_user' } },
      planContext: {}, preferences, updatedAt: 1,
    }),
    loadProgramBoard: () => ({ semesters: [], metadata: {} }),
    putProposal: async (record: any) => record,
    runAgent,
  })
  const send = async (handler: any, streaming = false) => {
    const res = response()
    const lines: string[] = []
    res.write = (chunk: string) => { lines.push(...chunk.split('\n').filter(Boolean)); return true }
    res.end = jest.fn()
    await handler({
      method: 'POST',
      headers: { cookie: `syllo_owner=${'x'.repeat(43)}`, ...(streaming ? { accept: 'application/x-ndjson' } : {}) },
      body: { ...validBody, preference_digest: preferenceDigest(preferences) },
    } as any, res)
    return streaming ? lines.map((line) => JSON.parse(line)).find((line) => line.type === 'result') : { status: res.statusCode, body: res.body }
  }

  test.each([10, 40, 150])('a conversation reply after %i tool calls parses and keeps the reply', async (calls) => {
    const events = [...toolEvents(calls), { type: 'assistant_message', text_he: 'הנה ההמלצה שלי.' }]
    const result = await send(handlerWith(async () => ({ outcome: 'conversation', messageHe: 'הנה ההמלצה שלי.', events })), true)
    expect(result.status).toBe(200)
    const parsed = conversationResponseSchema.safeParse(result.body)
    expect(parsed.success).toBe(true)
    // The bug: sending every raw event made the client reject the whole reply.
    if (calls >= 40) expect(conversationResponseSchema.safeParse({ ...result.body, events }).success).toBe(false)
    expect(result.body.events.some((event: any) => event.status === 'started')).toBe(false)
    expect(result.body.events.at(-1)).toEqual({ type: 'assistant_message', text_he: 'הנה ההמלצה שלי.' })
    // The latest step (the rejected one) survives trimming.
    expect(result.body.events).toContainEqual(expect.objectContaining({ status: 'rejected' }))
  })

  test('a proposal after 150 tool calls parses and keeps alternatives_ready', async () => {
    const result = await send(handlerWith(async () => ({
      outcome: 'proposal',
      messageHe: 'הכנתי חלופה חוקית.',
      summaryHe: '',
      tradeoffsHe: [],
      events: [...toolEvents(150), { type: 'assistant_message', text_he: 'הכנתי חלופה חוקית.' }],
      draftPlan: { semesters: { semester_a: ['COURSE-1'] } },
      validation: { valid: true },
    })))
    expect(result.status).toBe(200)
    expect(conversationResponseSchema.safeParse(result.body).success).toBe(true)
    expect(result.body.events).toContainEqual(expect.objectContaining({ type: 'alternatives_ready' }))
    expect(result.body.events).toContainEqual({ type: 'assistant_message', text_he: 'הכנתי חלופה חוקית.' })
  })

  test('a question after 150 tool calls parses and keeps the clarification', async () => {
    const events = [
      ...toolEvents(150),
      { type: 'assistant_message', text_he: 'כמה שעות בשבוע?' },
      { type: 'clarification', question_he: 'כמה שעות בשבוע?', question_id: 'max_weekly_hours', answer_type: 'number' },
    ]
    const result = await send(handlerWith(async () => ({ outcome: 'conversation', nextAction: 'ask', messageHe: 'כמה שעות בשבוע?', events })))
    expect(conversationResponseSchema.safeParse(result.body).success).toBe(true)
    expect(result.body.events).toContainEqual(expect.objectContaining({ type: 'clarification', question_id: 'max_weekly_hours' }))
  })
})

test('metering: every delivered reply (partial text included) consumes its credit; failures, conflicts and silent early stops release it', async () => {
  const preferences = { max_weekly_hours: 22, disallowed_course_ids: [] }
  const calls: string[] = []
  const openMeter = jest.fn(async () => {
    calls.push('open')
    return {
      funding: 'credits' as const,
      deliver: async (usage?: any) => { calls.push(`deliver:${usage?.input_tokens ?? '-'}`) },
      release: async (reason?: string) => { calls.push(`release:${reason}`) },
    }
  })
  const agents: Record<string, () => any> = {
    proposal: () => ({
      outcome: 'proposal', messageHe: 'הכנתי חלופה חוקית.', summaryHe: '', tradeoffsHe: [], events: [],
      draftPlan: { semesters: { semester_a: ['COURSE-1'] } }, validation: { valid: true },
      usage: { input_tokens: 321 },
    }),
    chat: () => ({ outcome: 'conversation', messageHe: 'תשובה', events: [], usage: { input_tokens: 12 } }),
    ask: () => ({ outcome: 'conversation', nextAction: 'ask', messageHe: 'שאלה?', events: [], usage: { input_tokens: 7 } }),
    stoppedEarly: () => ({ outcome: 'conversation', messageHe: 'עצרתי', events: [] }),
    stoppedEarlyPartial: () => ({ outcome: 'conversation', messageHe: 'חלק מהתשובה\n\nעצרתי', events: [], usage: { input_tokens: 40 } }),
    unavailable: () => ({ outcome: 'assistant_unavailable', messageHe: 'x', events: [] }),
    throws: () => { throw new Error('boom') },
  }
  const streamedThen: Record<string, (deps: any) => any> = {
    // The student watched text stream in, then the provider failed: the text was delivered.
    streamThenUnavailable: (deps) => { deps.onTextDelta?.('חלק מהתשובה'); return agents.unavailable() },
  }
  const make = (kind: string) => createConversationHandler({
    resolveModel: () => ({ model: {} as any, name: 'test-model' }),
    openMeter: openMeter as any,
    loadBoard: async () => null,
    loadAcademicContext: async () => ({
      ownerId: 'server-owner', programId: validBody.program_id, digest: validBody.academic_status_digest,
      personalStatus: { completed: [], completed_knowledge: { status: 'known', provenance: 'explicit_user' } },
      planContext: {}, preferences, updatedAt: 1,
    }),
    loadProgramBoard: () => ({ semesters: [], metadata: {} }),
    runAgent: async (_input: any, deps: any) => (streamedThen[kind] ? streamedThen[kind](deps) : agents[kind]()),
    putProposal: async (record: any) => record,
  })
  const body = { ...validBody, preference_digest: preferenceDigest(preferences) }
  const headers = { cookie: `syllo_owner=${'x'.repeat(43)}` }
  const run = async (kind: string, requestBody: any = body, extraHeaders: Record<string, string> = {}) => {
    calls.length = 0
    const res = response()
    res.write = () => true
    res.end = () => {}
    jest.spyOn(console, 'error').mockImplementation(() => {})
    await make(kind)({ method: 'POST', headers: { ...headers, ...extraHeaders }, body: requestBody } as any, res)
    return { status: res.statusCode, calls: [...calls] }
  }

  expect(await run('proposal')).toEqual({ status: 200, calls: ['open', 'deliver:321'] })
  expect(await run('chat')).toEqual({ status: 200, calls: ['open', 'deliver:12'] })
  expect(await run('ask')).toEqual({ status: 200, calls: ['open', 'deliver:7'] })
  expect(await run('stoppedEarly')).toEqual({ status: 200, calls: ['open', 'release:no_reply'] })
  // Partial text the student received is service delivered, early stop or not.
  expect(await run('stoppedEarlyPartial')).toEqual({ status: 200, calls: ['open', 'deliver:40'] })
  const streamed = await run('streamThenUnavailable', body, { accept: 'application/x-ndjson' })
  expect(streamed.calls).toEqual(['open', 'deliver:-'])
  expect(await run('unavailable')).toEqual({ status: 503, calls: ['open', 'release:no_reply'] })
  expect(await run('throws')).toEqual({ status: 500, calls: ['open', 'release:no_reply'] })
  // A stale context is refused before the model runs: nothing charged. (A newer board is not a conflict.)
  expect(await run('chat', { ...body, academic_status_digest: 'as_stale' })).toEqual({ status: 409, calls: ['open', 'release:no_reply'] })
})

// ─── Committed-course protection regression tests ─────────────────────────────
//
// When a proposal is built, the agent's draftPlan only contains "managed"
// (catalog-known, not-yet-completed) courses. The conversation handler must
// re-inject any "unmanaged" courses — completed courses and courses outside the
// program catalog — back into the proposal semesters so they are never silently
// removed when the student applies a plan.

describe('committed-course protection: augmentSemesters preserves unmanaged courses', () => {
  // Build a handler whose agent returns whatever draftPlan we pass, running against
  // the given board and personalStatus.
  const makeHandler = ({
    board,
    personalStatus = { completed: [] as any[], completed_knowledge: { status: 'known', provenance: 'explicit_user' } },
    programBoard = { semesters: [] as any[], metadata: {} as any },
    draftPlan,
  }: {
    board: Array<{ semesterId: string; courseIds: string[] }>,
    personalStatus?: Record<string, unknown>,
    programBoard?: Record<string, unknown>,
    draftPlan: Record<string, string[]>,
  }) => {
    const preferences = { max_weekly_hours: 22, disallowed_course_ids: [] }
    return createConversationHandler({
      resolveModel: () => ({ model: {} as any, name: 'test-model' } as any),
      loadBoard: async () => ({
        ownerId: 'server-owner', programId: validBody.program_id, version: 'bv_1',
        semesters: board, updatedAt: 1,
      } as any),
      loadAcademicContext: async () => ({
        ownerId: 'server-owner', programId: validBody.program_id,
        digest: validBody.academic_status_digest,
        personalStatus,
        planContext: {}, preferences, updatedAt: 1,
      }),
      loadProgramBoard: () => programBoard as any,
      runAgent: async () => ({
        outcome: 'proposal',
        messageHe: 'הכנתי חלופה.',
        summaryHe: '',
        tradeoffsHe: [],
        events: [{ type: 'assistant_message', text_he: 'הכנתי חלופה.' }],
        draftPlan: { semesters: draftPlan },
        validation: { valid: true },
      } as any),
      putProposal: async (record: any) => record,
    })
  }

  const send = async (handler: any) => {
    const preferences = { max_weekly_hours: 22, disallowed_course_ids: [] }
    const res = response()
    await handler({
      method: 'POST', headers: { cookie: `syllo_owner=${'x'.repeat(43)}` },
      body: { ...validBody, preference_digest: preferenceDigest(preferences) },
    } as any, res)
    return res
  }

  test('completed courses on the board are always included in proposal semesters', async () => {
    // The board has COMP-101 (completed) and COMP-201 (planned).
    // The agent's draft only mentions COMP-201 — it never puts completed courses in the plan.
    // The proposal semesters must still contain COMP-101 so it isn't deleted on apply.
    const handler = makeHandler({
      board: [{ semesterId: 'sem_a', courseIds: ['COMP-101', 'COMP-201'] }],
      personalStatus: {
        completed: [{ course_id: 'COMP-101', grade: 90 }],
        completed_knowledge: { status: 'known', provenance: 'explicit_user' },
      },
      programBoard: {
        semesters: [],
        metadata: {
          program_repository_courses: [
            { course_id: 'COMP-201', name_he: 'קורס', weekly_hours: 3, is_mandatory: false },
          ],
        },
      },
      draftPlan: { sem_a: ['COMP-201'] },
    })

    const res = await send(handler)
    expect(res.statusCode).toBe(200)
    const proposal = res.body.proposal as ConversationProposal
    const semA = proposal.alternatives[0].semesters.find((s: any) => s.semester_id === 'sem_a')
    expect(semA?.course_ids).toContain('COMP-101')
    expect(semA?.course_ids).toContain('COMP-201')
  })

  test('courses not in the program catalog are always included in proposal semesters', async () => {
    // MYSTERY-999 is on the board but not in the catalog, so model.profiles won't have it.
    // The agent won't put it in its plan. The proposal must still carry it.
    const handler = makeHandler({
      board: [{ semesterId: 'sem_b', courseIds: ['MYSTERY-999', 'KNOWN-100'] }],
      personalStatus: {
        completed: [],
        completed_knowledge: { status: 'known', provenance: 'explicit_user' },
      },
      programBoard: {
        semesters: [],
        metadata: {
          program_repository_courses: [
            { course_id: 'KNOWN-100', name_he: 'קורס ידוע', weekly_hours: 4, is_mandatory: false },
          ],
        },
      },
      draftPlan: { sem_b: ['KNOWN-100'] },
    })

    const res = await send(handler)
    expect(res.statusCode).toBe(200)
    const proposal = res.body.proposal as ConversationProposal
    const semB = proposal.alternatives[0].semesters.find((s: any) => s.semester_id === 'sem_b')
    expect(semB?.course_ids).toContain('MYSTERY-999')
    expect(semB?.course_ids).toContain('KNOWN-100')
  })

  test('stored candidates also carry unmanaged courses (not just wire response)', async () => {
    // The putProposal record is what the apply path uses. Confirm it also carries the completed course.
    const putProposal = jest.fn(async (record: any) => record)
    const preferences = { max_weekly_hours: 22, disallowed_course_ids: [] }
    const handler = createConversationHandler({
      resolveModel: () => ({ model: {} as any, name: 'test-model' } as any),
      loadBoard: async () => ({
        ownerId: 'server-owner', programId: validBody.program_id, version: 'bv_1',
        semesters: [{ semesterId: 'sem_c', courseIds: ['DONE-50', 'PLAN-60'] }], updatedAt: 1,
      } as any),
      loadAcademicContext: async () => ({
        ownerId: 'server-owner', programId: validBody.program_id,
        digest: validBody.academic_status_digest,
        personalStatus: {
          completed: [{ course_id: 'DONE-50', grade: 85 }],
          completed_knowledge: { status: 'known', provenance: 'explicit_user' },
        },
        planContext: {}, preferences, updatedAt: 1,
      }),
      loadProgramBoard: () => ({
        semesters: [],
        metadata: {
          program_repository_courses: [
            { course_id: 'PLAN-60', name_he: 'קורס', weekly_hours: 3, is_mandatory: false },
          ],
        },
      } as any),
      runAgent: async () => ({
        outcome: 'proposal', messageHe: 'הכנתי חלופה.', summaryHe: '', tradeoffsHe: [], events: [],
        draftPlan: { semesters: { sem_c: ['PLAN-60'] } }, validation: { valid: true },
      } as any),
      putProposal,
    })

    const res = response()
    await handler({
      method: 'POST', headers: { cookie: `syllo_owner=${'x'.repeat(43)}` },
      body: { ...validBody, preference_digest: preferenceDigest(preferences) },
    } as any, res)

    expect(res.statusCode).toBe(200)
    const record = putProposal.mock.calls[0][0]
    const recommended = record.candidates.find((c: any) => c.recommended)
    const semC = recommended.semesters.find((s: any) => s.semesterId === 'sem_c')
    expect(semC?.courseIds).toContain('DONE-50')
    expect(semC?.courseIds).toContain('PLAN-60')
  })

  test('managed plan courses moved by the agent reflect the agent decision (no over-protection)', async () => {
    // PLAN-A is a known catalog course the agent deliberately removed from sem_1 and placed in sem_2.
    // The proposal must NOT re-add it to sem_1 — only unmanaged courses get preserved.
    const handler = makeHandler({
      board: [
        { semesterId: 'sem_1', courseIds: ['PLAN-A'] },
        { semesterId: 'sem_2', courseIds: [] },
      ],
      personalStatus: {
        completed: [],
        completed_knowledge: { status: 'known', provenance: 'explicit_user' },
      },
      programBoard: {
        semesters: [],
        metadata: {
          program_repository_courses: [
            { course_id: 'PLAN-A', name_he: 'קורס', weekly_hours: 3, is_mandatory: false },
          ],
        },
      },
      draftPlan: { sem_1: [], sem_2: ['PLAN-A'] },
    })

    const res = await send(handler)
    expect(res.statusCode).toBe(200)
    const proposal = res.body.proposal as ConversationProposal
    const sem1 = proposal.alternatives[0].semesters.find((s: any) => s.semester_id === 'sem_1')
    const sem2 = proposal.alternatives[0].semesters.find((s: any) => s.semester_id === 'sem_2')
    // Agent moved it to sem_2 — that must hold, sem_1 must be empty.
    expect(sem1?.course_ids ?? []).not.toContain('PLAN-A')
    expect(sem2?.course_ids).toContain('PLAN-A')
  })

  test('a completed course present in multiple semesters is preserved in each', async () => {
    // Edge case: same completed course ID appears in two semesters (data anomaly on the board).
    // Both semesters must still contain it after augmentation.
    const handler = makeHandler({
      board: [
        { semesterId: 'sem_x', courseIds: ['MULTI-99', 'ACTIVE-1'] },
        { semesterId: 'sem_y', courseIds: ['MULTI-99', 'ACTIVE-2'] },
      ],
      personalStatus: {
        completed: [{ course_id: 'MULTI-99', grade: 70 }],
        completed_knowledge: { status: 'known', provenance: 'explicit_user' },
      },
      programBoard: {
        semesters: [],
        metadata: {
          program_repository_courses: [
            { course_id: 'ACTIVE-1', name_he: 'קורס א', weekly_hours: 3, is_mandatory: false },
            { course_id: 'ACTIVE-2', name_he: 'קורס ב', weekly_hours: 3, is_mandatory: false },
          ],
        },
      },
      draftPlan: { sem_x: ['ACTIVE-1'], sem_y: ['ACTIVE-2'] },
    })

    const res = await send(handler)
    expect(res.statusCode).toBe(200)
    const proposal = res.body.proposal as ConversationProposal
    const semX = proposal.alternatives[0].semesters.find((s: any) => s.semester_id === 'sem_x')
    const semY = proposal.alternatives[0].semesters.find((s: any) => s.semester_id === 'sem_y')
    expect(semX?.course_ids).toContain('MULTI-99')
    expect(semY?.course_ids).toContain('MULTI-99')
  })
})

test.each(['he', 'en'] as const)('a %s turn that saves preferences receipts what was recorded and discloses unknown history', async (locale) => {
  const preferences = { max_weekly_hours: 22 }
  const handler = createConversationHandler({
    resolveModel: () => ({ model: {} as any, name: 'test-model' }),
    loadBoard: async () => null,
    // No completed_knowledge marker: the history is unknown, not "none".
    loadAcademicContext: async () => ({
      ownerId: 'server-owner', programId: validBody.program_id,
      digest: validBody.academic_status_digest, personalStatus: { completed: [] },
      planContext: {}, preferences, updatedAt: 1,
    }),
    loadProgramBoard: () => ({ semesters: [], metadata: {} }),
    runAgent: async ({ session }) => {
      session.updatePreferences({ max_weekly_hours: 18, wanted_course_ids: ['0542-2400'] })
      return { outcome: 'conversation', messageHe: 'עדכנתי.', events: [] }
    },
    putAcademicContext: async (input: any) => ({ ...input, updatedAt: 2 }),
  })
  const res = response()
  await handler({
    method: 'POST', headers: { cookie: `syllo_owner=${'x'.repeat(43)}` },
    body: { ...validBody, locale, preference_digest: preferenceDigest(preferences) },
  } as any, res)

  expect(res.statusCode).toBe(200)
  expect(res.body.recorded_he).toEqual(expect.arrayContaining([
    locale === 'en' ? 'Recorded: Prefer to include 0542-2400' : 'נרשם: העדפה לכלול את 0542-2400',
    locale === 'en' ? 'Recorded: Weekly limit of 18 hours' : 'נרשם: מגבלת עומס של עד 18 שעות שבועיות',
  ]))
  expect(res.body.history_notice_he).toContain(locale === 'en' ? 'Completed-course history is unknown' : 'היסטוריית הקורסים שהושלמו עדיין לא ידועה')
  expect(res.body.history_notice_he).toContain(locale === 'en' ? 'planning assumes' : 'התכנון מניח')
  // The new fields are part of the wire contract the client parses.
  expect(conversationResponseSchema.safeParse(res.body).success).toBe(true)
})

test('known history gets no notice, and a turn that saves nothing gets no receipts', async () => {
  const preferences = { max_weekly_hours: 22, disallowed_course_ids: [] }
  const handler = createConversationHandler({
    resolveModel: () => ({ model: {} as any, name: 'test-model' }),
    loadBoard: async () => null,
    loadAcademicContext: async () => ({
      ownerId: 'server-owner', programId: validBody.program_id,
      digest: validBody.academic_status_digest,
      personalStatus: { completed: [], completed_knowledge: { status: 'known', provenance: 'explicit_user' } },
      planContext: {}, preferences, updatedAt: 1,
    }),
    loadProgramBoard: () => ({ semesters: [], metadata: {} }),
    runAgent: async () => ({ outcome: 'conversation', messageHe: 'שלום.', events: [] }),
    putAcademicContext: async (input: any) => ({ ...input, updatedAt: 2 }),
  })
  const res = response()
  await handler({
    method: 'POST', headers: { cookie: `syllo_owner=${'x'.repeat(43)}` },
    body: { ...validBody, preference_digest: preferenceDigest(preferences) },
  } as any, res)

  expect(res.statusCode).toBe(200)
  expect(res.body).not.toHaveProperty('recorded_he')
  expect(res.body).not.toHaveProperty('history_notice_he')
})


test('English locale passes strict request validation; unsupported locale fails before model selection', async () => {
  const resolveModel=jest.fn(()=>null)
  const handler=createConversationHandler({resolveModel})
  const invalid=response()
  await handler({method:'POST',body:{...validBody,locale:'fr'}} as any,invalid)
  expect(invalid.statusCode).toBe(400)
  expect(resolveModel).not.toHaveBeenCalled()
  const english=response()
  await handler({method:'POST',body:{...validBody,locale:'en'}} as any,english)
  expect(english.statusCode).toBe(503)
  expect(english.body.message_he).toBe('The academic assistant is unavailable right now.')
  expect(conversationResponseSchema.safeParse(english.body).success).toBe(true)
})

test('route forwards selected locale and unchanged history/preferences to injected planner model', async () => {
  const prefs={max_weekly_hours:21,disallowed_course_ids:[]}
  const runAgent=jest.fn(async (input:any)=>({
    outcome:'conversation',nextAction:'ask',
    messageHe:input.locale==='en'?'Which electives interest you?':'אילו קורסי בחירה מעניינים אותך?',
    events:[{type:'clarification',question_id:'track_or_focus',answer_type:'text',question_he:input.locale==='en'?'Which electives interest you?':'אילו קורסי בחירה מעניינים אותך?'}],
  } as any))
  const putProposal=jest.fn()
  const handler=createConversationHandler({
    resolveModel:()=>({model:{} as any,name:'mock'}),
    openMeter:async()=>({funding:'credits',deliver:async()=>{},release:async()=>{}} as any),
    loadBoard:async()=>null,
    loadAcademicContext:async()=>({ownerId:'server-owner',programId:validBody.program_id,digest:validBody.academic_status_digest,personalStatus:{completed:[],completed_knowledge:{status:'known',provenance:'explicit_user'}},planContext:{},preferences:prefs,updatedAt:1}),
    loadProgramBoard:()=>({semesters:[],metadata:{}}),runAgent,putProposal,sessionStore:null,
  })
  for (const locale of ['en','he',undefined]) {
    const res=response()
    const history=[{role:'user',text:'I prefer 21 hours.'},{role:'assistant',text:'Understood.'},{role:'user',text:'What comes next?'}]
    await handler({method:'POST',headers:{cookie:`syllo_owner=${'x'.repeat(43)}`},body:{...validBody,preference_digest:preferenceDigest(prefs),transcript:history,...(locale?{locale}:{})}} as any,res)
    expect(res.statusCode).toBe(200)
    expect(conversationResponseSchema.safeParse(res.body).success).toBe(true)
    const call=runAgent.mock.calls.at(-1)![0]
    expect(call.locale).toBe(locale??'he')
    expect(call.transcript).toEqual(history)
    expect(call.session.preferences.max_weekly_hours).toBe(21)
    expect(res.body.message_he).toBe(locale==='en'?'Which electives interest you?':'אילו קורסי בחירה מעניינים אותך?')
  }
  expect(putProposal).not.toHaveBeenCalled()
})
