import { buildQuotaBreakdown, buildQuotaOverflowBreakdown, type QuotaPlacement } from './quota-overflow'

const placement = (courseId: string, hours: number | null, isMandatory: boolean): QuotaPlacement =>
  ({ courseId, hours, isMandatory })

test('192/185: splits the overflow into completed, locked mandatory and flexible hours', () => {
  const breakdown = buildQuotaOverflowBreakdown({
    plannedHours: 92, completedHours: 100, totalRequiredHours: 185,
    placements: [
      placement('M-1', 40, true), placement('M-2', 30, true),
      placement('E-1', 12, false), placement('E-2', 10, false),
    ],
  })
  expect(breakdown).toEqual({
    totalHours: 192, requiredHours: 185, overflowHours: 7, remainingHours: 0,
    completedHours: 100, unnamedCompletedHours: 0,
    lockedMandatoryHours: 70, lockedMandatoryCount: 2,
    gatewayHours: 0, gatewayCount: 0,
    flexibleHours: 22, flexibleCount: 2, otherHours: 0, unknownHoursCount: 0,
  })
})

test('no overflow (at or under quota) returns null', () => {
  const base = { completedHours: 0, totalRequiredHours: 185, placements: [] }
  expect(buildQuotaOverflowBreakdown({ ...base, plannedHours: 185 })).toBeNull()
  expect(buildQuotaOverflowBreakdown({ ...base, plannedHours: 180 })).toBeNull()
})

test('an annual mandatory course placed in both semesters counts hours per placement, once as a course', () => {
  const breakdown = buildQuotaOverflowBreakdown({
    plannedHours: 190, completedHours: 0, totalRequiredHours: 185,
    placements: [placement('ANN-1', 4, true), placement('ANN-1', 4, true), placement('E-1', 182, false)],
  })
  expect(breakdown?.lockedMandatoryHours).toBe(8)
  expect(breakdown?.lockedMandatoryCount).toBe(1)
  expect(breakdown?.overflowHours).toBe(5)
})

test('unattributable remainder and unknown hours are reported, not hidden', () => {
  const breakdown = buildQuotaOverflowBreakdown({
    // Server credited 6 unnamed completed hours inside plannedHours; one
    // placement has no known hours at all.
    plannedHours: 192, completedHours: 0, totalRequiredHours: 185,
    placements: [placement('M-1', 100, true), placement('E-1', 86, false), placement('X-1', null, false)],
  })
  expect(breakdown?.otherHours).toBe(6)
  expect(breakdown?.unknownHoursCount).toBe(1)
  const parts = breakdown!.completedHours + breakdown!.lockedMandatoryHours
    + breakdown!.flexibleHours + breakdown!.otherHours
  expect(parts).toBe(breakdown!.totalHours)
})

test('exactly at quota (185/185) still breaks down, incl. שער רוח and unnamed completed credit', () => {
  const breakdown = buildQuotaBreakdown({
    // planned includes 2 unnamed שער רוח hours the server counted.
    plannedHours: 85, completedHours: 100, totalRequiredHours: 185, unnamedCompletedHours: 2,
    placements: [
      placement('M-1', 60, true),
      { courseId: 'G-1', hours: 2, isMandatory: false, isGateway: true },
      { courseId: 'G-2', hours: 2, isMandatory: false, isGateway: true },
      placement('E-1', 19, false),
    ],
  })
  expect(breakdown?.overflowHours).toBe(0)
  expect(breakdown?.remainingHours).toBe(0)
  expect(breakdown?.gatewayHours).toBe(4)
  expect(breakdown?.gatewayCount).toBe(2)
  expect(breakdown?.unnamedCompletedHours).toBe(2)
  const parts = breakdown!.completedHours + breakdown!.unnamedCompletedHours
    + breakdown!.lockedMandatoryHours + breakdown!.flexibleHours + breakdown!.otherHours
  expect(parts).toBe(185)
  // The overflow-only view stays null at quota.
  expect(buildQuotaOverflowBreakdown({
    plannedHours: 85, completedHours: 100, totalRequiredHours: 185, placements: [],
  })).toBeNull()
})

test('under quota reports the remaining hours and still reconciles', () => {
  const breakdown = buildQuotaBreakdown({
    plannedHours: 50, completedHours: 100, totalRequiredHours: 185,
    placements: [placement('M-1', 40, true), placement('E-1', 10, false)],
  })
  expect(breakdown?.totalHours).toBe(150)
  expect(breakdown?.remainingHours).toBe(35)
  expect(breakdown?.overflowHours).toBe(-35)
})
