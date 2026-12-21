import { completedHoursBeyondBoard } from './completed-credit'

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
