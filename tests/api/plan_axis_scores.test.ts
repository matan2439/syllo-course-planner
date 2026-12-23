import { planAxisScores } from '../../api/ai/plan_axis_scores'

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

test('no grade data at all is null, never a fabricated number; market axis is explicit no_data', () => {
  const axis = planAxisScores([{ courseIds: ['C', 'D', 'MISSING'] }], (id) => profiles[id])
  expect(axis.grade.value).toBeNull()
  expect(axis.grade.coursesWithData).toBe(0)
  expect(axis.market).toEqual({ status: 'no_data' })
})
