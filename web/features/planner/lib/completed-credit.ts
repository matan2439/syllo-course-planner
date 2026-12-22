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
 */
export function completedHoursBeyondBoard(input: {
  /** Completed course id → credit hours (named courses only). */
  completedCredit?: Readonly<Record<string, number>>
  /** Course ids placed on the shown board (already inside planned hours). */
  onBoardIds: ReadonlySet<string>
  /** Entered prior-hours total, including any hours-only exemption. */
  priorHours?: number | null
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
  const beyond = Math.max(namedOffBoard, prior - namedOnBoard, 0)
  return Math.round(beyond * 10) / 10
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
