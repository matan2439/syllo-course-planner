/**
 * Completed credit beyond the board, for the progress badge / quota display.
 *
 * Two student-reported facts feed it, with the same semantics the planner
 * request uses (build-plan-request.ts): named completed courses, and the
 * prior-hours TOTAL the student entered ("ש״ש שהושלמו מחוץ לרשימה"). The
 * entered total is how an hours-only exemption with no course behind it
 * (e.g. a Rover 2 ש״ש exemption) is represented until exemptions get a
 * first-class record: the student includes it in the total, and the known
 * completed credit is max(named, entered total) — never the sum, so marking
 * a course and also entering its hours cannot double-count.
 *
 * Named completed courses already placed on the board are inside the planned
 * hours, so only the part beyond the board is returned.
 *
 * A third channel overlaps both: the unnamed category counter ("שער רוח
 * שהשלמתי"), whose hours the server already adds into planned hours
 * (requirements_recompute.ts). The entered prior total is the TOTAL completed
 * hours, so it already contains those שער רוח hours too — without subtracting
 * them here, one counted course raised the badge twice (+2 ש"ש).
 */
export function completedHoursBeyondBoard(input: {
  /** Completed course id → credit hours (named courses only). */
  completedCredit?: Readonly<Record<string, number>>
  /** Course ids placed on the shown board (already inside planned hours). */
  onBoardIds: ReadonlySet<string>
  /** Entered prior-hours total, including any hours-only exemption. */
  priorHours?: number | null
  /** Unnamed completed hours already inside the server planned hours (see unnamedCompletedHours). */
  unnamedCompletedHours?: number | null
}): number {
  let namedOffBoard = 0
  let namedOnBoard = 0
  for (const [id, hours] of Object.entries(input.completedCredit ?? {})) {
    if (!Number.isFinite(hours)) continue
    if (input.onBoardIds.has(id)) namedOnBoard += hours
    else namedOffBoard += hours
  }
  const prior = typeof input.priorHours === 'number' && Number.isFinite(input.priorHours)
    ? Math.max(0, input.priorHours)
    : 0
  const unnamed = typeof input.unnamedCompletedHours === 'number' && Number.isFinite(input.unnamedCompletedHours)
    ? Math.max(0, input.unnamedCompletedHours)
    : 0
  const beyond = Math.max(namedOffBoard, prior - namedOnBoard, 0) - unnamed
  return Math.round(Math.max(0, beyond) * 10) / 10
}

/**
 * Hours the server added into planned hours for the unnamed category counter,
 * mirroring requirements_recompute.ts: per category, only the part of the
 * counter beyond the named completed courses in it is genuinely unnamed (the
 * counter is a total), weighted by the category's uniform per-course hours.
 * A mixed-hours category is not guessed (the server flags it unknown instead).
 */
export function unnamedCompletedHours(input: {
  /** Category id → completed courses counted without naming them. */
  counts?: Readonly<Record<string, number>>
  /** Category id → named completed courses in it (already inside the counter). */
  namedCompletedByCategory?: Readonly<Record<string, number>>
  /** Category id → known per-course hours of its catalog courses. */
  courseHoursByCategory?: Readonly<Record<string, readonly (number | null | undefined)[]>>
}): number {
  let total = 0
  for (const [categoryId, count] of Object.entries(input.counts ?? {})) {
    if (!Number.isFinite(count) || count <= 0) continue
    const named = input.namedCompletedByCategory?.[categoryId] ?? 0
    const effective = Math.max(0, count - (Number.isFinite(named) ? named : 0))
    if (effective <= 0) continue
    const known = new Set((input.courseHoursByCategory?.[categoryId] ?? [])
      .filter((h): h is number => typeof h === 'number' && Number.isFinite(h)))
    if (known.size === 1) total += effective * [...known][0]
  }
  return Math.round(total * 10) / 10
}

/**
 * Align the preview badge with the degree total the server engine validated.
 *
 * The badge normally shows plannedHours + completedHoursBeyondBoard, but for a
 * proposal preview the planned snapshot is recomputed over the augmented board
 * (completed/unknown committed courses re-added for preservation, unnamed
 * completed credit inside planned hours) while the entered prior total already
 * contains that same credit — adding the two double-counted it (a plan the
 * engine validated at 185/185 previewed as 189/185). When the server sends the
 * validated total, planned/remaining are shifted so the badge arithmetic lands
 * on it exactly, and the quota-overflow split reconciles with the same total.
 */
export function alignPreviewRequirements<T extends {
  plannedHours: number
  remainingHours: number
  totalRequiredHours: number
}>(requirements: T, completedHours: number, degreeHours: number | null | undefined): T {
  if (typeof degreeHours !== 'number' || !Number.isFinite(degreeHours)) return requirements
  return {
    ...requirements,
    plannedHours: Math.round((degreeHours - completedHours) * 10) / 10,
    remainingHours: Math.round((Math.max(0, requirements.totalRequiredHours - degreeHours) + completedHours) * 10) / 10,
  }
}
