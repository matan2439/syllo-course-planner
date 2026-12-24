import { planAxisScores, marketAxisRankScore, MARKET_ESTIMATE_DISCLAIMER_HE } from '../../api/ai/plan_axis_scores'

const profiles: Record<string, { hours: number | null; grade_average: number | null }> = {
  A: { hours: 4, grade_average: 90 },
  B: { hours: 2, grade_average: 80 },
  C: { hours: 3, grade_average: null },
  D: { hours: null, grade_average: 99 },
}

test('grade axis is hours-weighted with explicit coverage; no-data courses are excluded, not zeroed', () => {
  const axis = planAxisScores(
    [{ courseIds: ['A', 'B'] }, { courseIds: ['C', 'A'] }],
    (id) => profiles[id],
  )
  // (90*4 + 80*2) / 6 = 86.67; C has hours but no grade data.
  expect(axis.grade.value).toBe(86.67)
  expect(axis.grade.gradedHours).toBe(6)
  expect(axis.grade.totalHours).toBe(9)
  expect(axis.grade.coursesWithData).toBe(2)
  expect(axis.grade.coursesTotal).toBe(3)
})

test('no grade data at all is null, never a fabricated number; no identified area = explicit unknown', () => {
  const axis = planAxisScores([{ courseIds: ['C', 'D', 'MISSING'] }], (id) => profiles[id])
  expect(axis.grade.value).toBeNull()
  expect(axis.grade.coursesWithData).toBe(0)
  expect(axis.market.status).toBe('unknown_area')
  expect(axis.market.labelHe).toContain('לא זוהה תחום התמחות')
  expect(marketAxisRankScore(axis.market)).toBeNull()
})

const marketProfiles: Record<string, {
  hours: number | null; grade_average: number | null; is_mandatory?: boolean; marketAreas?: string[]
}> = {
  ROBOTICS: { hours: 4, grade_average: null, marketAreas: ['robotics'] },
  POWER: { hours: 4, grade_average: null, marketAreas: ['energy_power'] },
  DESIGN: { hours: 3, grade_average: null, marketAreas: ['mechanical_design'] },
  MANDATORY_ROBOTICS: { hours: 4, grade_average: null, is_mandatory: true, marketAreas: ['robotics'] },
  UNKNOWN_AREA: { hours: 3, grade_average: null, marketAreas: ['general'] },
}

test('market axis is a labelled directional estimate by specialization area, never a figure', () => {
  const robotics = planAxisScores([{ courseIds: ['ROBOTICS'] }], (id) => marketProfiles[id])
  expect(robotics.market).toMatchObject({ status: 'directional_estimate', level: 'high', areas: ['robotics'] })
  expect(robotics.market.labelHe).toContain('ביקוש בשוק העבודה: גבוה (רובוטיקה)')
  expect(robotics.market.labelHe).toContain(MARKET_ESTIMATE_DISCLAIMER_HE)
  expect(robotics.market.labelHe).not.toMatch(/\d|₪|%/)
  // The electric-company track estimates below robotics (directional, coarse).
  const power = planAxisScores([{ courseIds: ['POWER'] }], (id) => marketProfiles[id])
  expect(power.market).toMatchObject({ status: 'directional_estimate', level: 'medium' })
  expect(marketAxisRankScore(robotics.market)).toBeGreaterThan(marketAxisRankScore(power.market)!)
  const design = planAxisScores([{ courseIds: ['DESIGN'] }], (id) => marketProfiles[id])
  expect(design.market).toMatchObject({ level: 'medium_high' })
})

test('electives carry the specialization signal; mandatory only as fallback; unknown area never guessed', () => {
  const mixed = planAxisScores(
    [{ courseIds: ['MANDATORY_ROBOTICS', 'POWER'] }], (id) => marketProfiles[id],
  )
  expect(mixed.market).toMatchObject({ level: 'medium', areas: ['energy_power'] })
  const mandatoryOnly = planAxisScores(
    [{ courseIds: ['MANDATORY_ROBOTICS'] }], (id) => marketProfiles[id],
  )
  expect(mandatoryOnly.market).toMatchObject({ level: 'high', areas: ['robotics'] })
  const unknown = planAxisScores([{ courseIds: ['UNKNOWN_AREA'] }], (id) => marketProfiles[id])
  expect(unknown.market.status).toBe('unknown_area')
})
