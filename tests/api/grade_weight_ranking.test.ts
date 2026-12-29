/**
 * The student's stated grade_average weight steers alternative ranking;
 * market_demand steers by its directional estimate level (never a figure).
 *
 * Tiers (plan_axis_scores): absent/0 = legacy order exactly; low (<0.5) only
 * breaks soft ties; high (>=0.5) compares before the soft remainder — always
 * strictly after the hard prefix, so an illegal plan never wins on grades.
 */
import { compareRankable, type RankableCandidate } from '../../api/ai/candidate_set'
import {
  gradeAxisRankScore, axisWeightTier, axisWeightsFromObjectives,
} from '../../api/ai/plan_axis_scores'
import { buildPlanAlternatives } from '../../api/ai/plan_alternatives'

// scoreVector: [g1, g2a, g2b, g3, g5, g5b, gFit, g4a, g4b, g6]
// HARD_AND_POLICY_PREFIX = first 6; gFit is the first soft term.
const cand = (
  identity: string,
  over: Partial<RankableCandidate> = {},
): RankableCandidate => ({
  scoreVector: [100, 1, 1, 0, 0, 0, 0, -20, 0, -10],
  normalizedIdentity: identity,
  vector: [],
  gradeAxisScore: null,
  ...over,
})
const order = (list: RankableCandidate[], weights?: Parameters<typeof compareRankable>[3]) =>
  [...list].sort((a, b) => compareRankable(a, b, undefined, weights))
    .map((c) => c.normalizedIdentity)

// A wins on interest fit (soft), B wins on historical grade average.
const A = cand('a_interest', { scoreVector: [100, 1, 1, 0, 0, 0, 5, -20, 0, -10], gradeAxisScore: 80 })
const B = cand('b_grades', { scoreVector: [100, 1, 1, 0, 0, 0, 1, -20, 0, -10], gradeAxisScore: 92 })

test('no weight / zero weight = legacy order (interest fit decides)', () => {
  expect(order([B, A])).toEqual(['a_interest', 'b_grades'])
  expect(order([B, A], { gradeAverage: 0 })).toEqual(['a_interest', 'b_grades'])
  expect(order([B, A], {})).toEqual(['a_interest', 'b_grades'])
})

test('low grade weight does not override soft terms, only breaks soft ties', () => {
  expect(order([B, A], { gradeAverage: 0.2 })).toEqual(['a_interest', 'b_grades'])
  const tiedLow = cand('a_low_grade', { gradeAxisScore: 78 })
  const tiedHigh = cand('z_high_grade', { gradeAxisScore: 91 })
  // Soft terms tie; identity alone would put a_low_grade first.
  expect(order([tiedHigh, tiedLow])).toEqual(['a_low_grade', 'z_high_grade'])
  expect(order([tiedLow, tiedHigh], { gradeAverage: 0.2 })).toEqual(['z_high_grade', 'a_low_grade'])
})

test('high grade weight flips the same pair: higher historical average ranks first', () => {
  expect(order([A, B], { gradeAverage: 0.9 })).toEqual(['b_grades', 'a_interest'])
  expect(order([A, B], { gradeAverage: 0.5 })).toEqual(['b_grades', 'a_interest'])
})

test('illegal / incomplete plan never rises on grade average, even at max weight', () => {
  // Worse hard prefix: fewer degree hours + legality penalty (g3), great grades.
  const illegal = cand('illegal', {
    scoreVector: [90, 1, 1, -10, 0, 0, 9, -20, 0, -10], gradeAxisScore: 99,
  })
  const legal = cand('legal', { gradeAxisScore: 70 })
  expect(order([illegal, legal], { gradeAverage: 1 })).toEqual(['legal', 'illegal'])
  // Missing mandatory requirement (g2a) also stays blocking.
  const missingReq = cand('missing', {
    scoreVector: [100, 0.5, 1, 0, 0, 0, 9, -20, 0, -10], gradeAxisScore: 99,
  })
  expect(order([missingReq, legal], { gradeAverage: 1 })).toEqual(['legal', 'missing'])
})

test('market_demand weight steers by directional estimate level, same tiers as grade', () => {
  // A wins on interest fit (soft) but estimates medium; B estimates high.
  const aMed = cand('a_interest', { scoreVector: [100, 1, 1, 0, 0, 0, 5, -20, 0, -10], marketAxisScore: 1 })
  const bHigh = cand('b_market', { scoreVector: [100, 1, 1, 0, 0, 0, 1, -20, 0, -10], marketAxisScore: 3 })
  expect(order([bHigh, aMed])).toEqual(['a_interest', 'b_market']) // no weight = legacy
  expect(order([bHigh, aMed], { marketDemand: 0 })).toEqual(['a_interest', 'b_market'])
  expect(order([bHigh, aMed], { marketDemand: 0.2 })).toEqual(['a_interest', 'b_market']) // low: soft wins
  expect(order([aMed, bHigh], { marketDemand: 0.9 })).toEqual(['b_market', 'a_interest']) // high flips
  // Low weight breaks soft ties; unknown area ranks below an estimate.
  const tiedUnknown = cand('a_unknown', { marketAxisScore: null })
  const tiedMed = cand('z_medium', { marketAxisScore: 2 })
  expect(order([tiedMed, tiedUnknown], { marketDemand: 0.2 })).toEqual(['z_medium', 'a_unknown'])
  // Illegal plan never rises on market estimate, even at max weight.
  const illegal = cand('illegal', {
    scoreVector: [90, 1, 1, -10, 0, 0, 9, -20, 0, -10], marketAxisScore: 3,
  })
  const legal = cand('legal', { marketAxisScore: 1 })
  expect(order([illegal, legal], { marketDemand: 1 })).toEqual(['legal', 'illegal'])
})

test('grade rank score requires reasonable coverage; thin data is null, not a number', () => {
  expect(gradeAxisRankScore({ value: 95, gradedHours: 2, totalHours: 20, coursesWithData: 1, coursesTotal: 6 })).toBeNull()
  expect(gradeAxisRankScore({ value: 95, gradedHours: 10, totalHours: 20, coursesWithData: 3, coursesTotal: 6 })).toBe(95)
  expect(gradeAxisRankScore({ value: null, gradedHours: 0, totalHours: 20, coursesWithData: 0, coursesTotal: 6 })).toBeNull()
  // Evidenced beats no-evidence at high weight; two no-evidence plans keep legacy order.
  const evidenced = cand('z_evidenced', { gradeAxisScore: 75 })
  const unknown = cand('a_unknown', { gradeAxisScore: null })
  expect(order([unknown, evidenced], { gradeAverage: 0.9 })).toEqual(['z_evidenced', 'a_unknown'])
})

test('only confirmed stated weights steer; absent stays absent (no fixed default)', () => {
  expect(axisWeightsFromObjectives([])).toBeUndefined()
  expect(axisWeightsFromObjectives([
    { id: 'grade_average', weight: 0.9, confirmed: false },
  ])).toBeUndefined()
  expect(axisWeightsFromObjectives([
    { id: 'grade_average', weight: 0.9, confirmed: true },
    { id: 'specialization', weight: 0.8, confirmed: true },
  ])).toEqual({ gradeAverage: 0.9, marketDemand: null })
})

// ── Hebrew explanation on the alternative card ──────────────────────────────

const profile = (grade: number) => ({ hours: 4, grade_average: grade, name_he: 'קורס' })
const planCandidate = (id: string, rank: number, courseId: string) => ({
  id, rank, valid: true, validationErrors: [], nonDominated: true,
  normalizedIdentity: id, composedUtility: 0, objectiveScores: [],
  state: { semesters: { year_3_semester_a: [courseId] } },
}) as any
const model = {
  profiles: new Map([['EASY', profile(93)], ['HARD', profile(76)]]),
} as any
const alternativesInput = (axisWeights?: { gradeAverage: number }) => ({
  candidates: [planCandidate('c_easy', 0, 'EASY'), planCandidate('c_hard', 1, 'HARD')],
  selectedId: 'c_easy', model, constraintFingerprint: 'cf', snapshotId: 's',
  profileVersion: 1, objectiveIds: [], ...(axisWeights ? { axisWeights } : {}),
})

test('recommended card explains the grade emphasis in Hebrew only when a weight was stated', () => {
  const withWeight = buildPlanAlternatives(alternativesInput({ gradeAverage: 0.9 }))
  const recommended = withWeight.find((a) => a.recommended)!
  expect(recommended.differencesHe[0]).toContain('דורגה ראשונה גם כי ביקשת דגש על ממוצע הציונים')
  expect(recommended.differences[0].kind).toBe('grade_average')

  const withoutWeight = buildPlanAlternatives(alternativesInput())
  expect(withoutWeight.every((a) => !a.differencesHe.some((d) => d.includes('דגש על ממוצע')))).toBe(true)
})

test('non-recommended grade leader is named honestly, without claiming it should have won', () => {
  const input = alternativesInput({ gradeAverage: 0.9 })
  input.candidates = [planCandidate('c_hard', 0, 'HARD'), planCandidate('c_easy', 1, 'EASY')]
  input.selectedId = 'c_hard'
  const alternatives = buildPlanAlternatives(input)
  const leader = alternatives.find((a) => a.candidateId === 'c_easy')!
  expect(leader.differencesHe[0]).toContain('בציר הממוצע שביקשת להדגיש היא מובילה')
  expect(leader.differencesHe[0]).toContain('הדירוג הכולל שקל גם את שאר האילוצים')
})

test('English alternatives keep the same identities, scores and ranking while localizing factual notes', () => {
  const input = alternativesInput({ gradeAverage: 0.9 })
  const en = buildPlanAlternatives({ ...input, locale: 'en' })
  const he = buildPlanAlternatives(input)
  expect(en.map(a => [a.candidateId,a.recommended,a.semesters,a.axisScores])).toEqual(he.map(a => [a.candidateId,a.recommended,a.semesters,a.axisScores]))
  expect(en[0].labelHe).toBe('Alternative 1')
  expect(en[0].differencesHe[0]).toContain('weighted historical average 93.0')
  expect(en[1].differencesHe).toEqual(expect.arrayContaining(['Includes HARD', 'Excludes EASY']))
  expect(en.flatMap(a => a.differencesHe).join(' ')).not.toMatch(/[א-ת]/)
})

test('English market ranking retains the directional disclaimer and axis identity', () => {
  const input = { ...alternativesInput(), axisWeights: { marketDemand: 0.9 },
    model: { profiles: new Map([
      ['EASY', { ...profile(93), syllabus_summary_he: 'robotics' }],
      ['HARD', { ...profile(76), syllabus_summary_he: 'manufacturing' }],
    ]) } as any }
  const en = buildPlanAlternatives({ ...input, locale: 'en' })
  const he = buildPlanAlternatives(input)
  expect(en.map(a => [a.candidateId, a.axisScores])).toEqual(he.map(a => [a.candidateId, a.axisScores]))
  expect(en[0].differencesHe.join(' ')).toContain('estimated demand high')
  expect(en[0].differencesHe.join(' ')).toContain('Directional estimate, not exact salary/job data')
})
