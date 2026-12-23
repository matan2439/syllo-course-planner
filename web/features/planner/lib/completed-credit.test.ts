import { alignPreviewRequirements, completedHoursBeyondBoard, unnamedCompletedHours } from './completed-credit'

test('named completed courses off the board count toward the quota badge', () => {
  expect(completedHoursBeyondBoard({
    completedCredit: { a: 4, b: 6 }, onBoardIds: new Set(), priorHours: null,
  })).toBe(10)
})

test('an hours-only exemption (e.g. Rover 2) entered in the prior-hours total raises the badge', () => {
  // 10 named hours + a 2-hour exemption with no course: the student enters the
  // 12-hour total, and the badge must show 12, not the named 10.
  expect(completedHoursBeyondBoard({
    completedCredit: { a: 4, b: 6 }, onBoardIds: new Set(), priorHours: 12,
  })).toBe(12)
})

test('the prior-hours total never lowers the badge below the named completed hours', () => {
  // Server semantics (build-plan-request): known completed = max(named, entered total).
  expect(completedHoursBeyondBoard({
    completedCredit: { a: 4, b: 6 }, onBoardIds: new Set(), priorHours: 8,
  })).toBe(10)
})

test('named completed courses already on the board are not double-counted', () => {
  // a (4) is on the board and already inside planned hours; b (6) is off-board.
  // Entered total 12 => 8 beyond the board (6 named + 2 exemption), not 12.
  expect(completedHoursBeyondBoard({
    completedCredit: { a: 4, b: 6 }, onBoardIds: new Set(['a']), priorHours: 12,
  })).toBe(8)
})

test('missing or invalid prior hours fall back to the named completed hours', () => {
  expect(completedHoursBeyondBoard({
    completedCredit: { a: 4 }, onBoardIds: new Set(), priorHours: Number.NaN,
  })).toBe(4)
  expect(completedHoursBeyondBoard({
    completedCredit: undefined, onBoardIds: new Set(), priorHours: -3,
  })).toBe(0)
  expect(completedHoursBeyondBoard({
    completedCredit: undefined, onBoardIds: new Set(), priorHours: 2,
  })).toBe(2)
})

test('preview badge lands on the engine-validated degree total, not planned + prior again', () => {
  // Live regression: planned snapshot over the augmented board (189 incl. credit
  // already in the entered prior) + beyond-board credit showed 189/185 for a plan
  // the engine validated at 185/185. Aligned, planned + completed == degreeHours.
  const requirements = { plannedHours: 181, remainingHours: 4, totalRequiredHours: 185 }
  const aligned = alignPreviewRequirements(requirements, 8, 185)
  expect(aligned.plannedHours + 8).toBe(185)
  expect(aligned.remainingHours - 8).toBe(0)
  // A genuinely over-quota proposal stays over: the badge must still flag it.
  const over = alignPreviewRequirements(requirements, 8, 189)
  expect(over.plannedHours + 8).toBe(189)
  // No server total (older payloads) leaves the snapshot untouched.
  expect(alignPreviewRequirements(requirements, 8, null)).toBe(requirements)
  expect(alignPreviewRequirements(requirements, 8, undefined)).toBe(requirements)
})

test('unnamed שער רוח hours already in planned hours are not added again via the prior total', () => {
  // Live regression (+2): prior total 12 already contains the counted שער רוח
  // course (2), and the server planned hours already contain it too, so only
  // the other 10 completed hours are beyond the board — not 12.
  expect(completedHoursBeyondBoard({
    completedCredit: { a: 4, b: 6 }, onBoardIds: new Set(), priorHours: 12, unnamedCompletedHours: 2,
  })).toBe(10)
  // Counter-only credit: nothing beyond the board, it is inside planned hours.
  expect(completedHoursBeyondBoard({
    completedCredit: undefined, onBoardIds: new Set(), priorHours: 2, unnamedCompletedHours: 2,
  })).toBe(0)
  // Invalid unnamed hours fall back to the previous arithmetic.
  expect(completedHoursBeyondBoard({
    completedCredit: { a: 4 }, onBoardIds: new Set(), priorHours: null, unnamedCompletedHours: Number.NaN,
  })).toBe(4)
})

test('unnamedCompletedHours mirrors the server: counter total minus named, uniform hours only', () => {
  const courseHoursByCategory = { shaar_ruach: [2, 2, null], mixed: [3, 4] }
  // One counted, none named: 2 hours already inside planned hours.
  expect(unnamedCompletedHours({ counts: { shaar_ruach: 1 }, courseHoursByCategory })).toBe(2)
  // The same course also named: the counter already contains it, nothing unnamed.
  expect(unnamedCompletedHours({
    counts: { shaar_ruach: 1 }, namedCompletedByCategory: { shaar_ruach: 1 }, courseHoursByCategory,
  })).toBe(0)
  // Two counted, one named: one genuinely unnamed course remains.
  expect(unnamedCompletedHours({
    counts: { shaar_ruach: 2 }, namedCompletedByCategory: { shaar_ruach: 1 }, courseHoursByCategory,
  })).toBe(2)
  // Mixed-hours category is not guessed, exactly like the server.
  expect(unnamedCompletedHours({ counts: { mixed: 1 }, courseHoursByCategory })).toBe(0)
  expect(unnamedCompletedHours({})).toBe(0)
})
