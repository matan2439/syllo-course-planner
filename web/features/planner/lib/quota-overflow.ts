/**
 * Degree-quota overflow breakdown (display only).
 *
 * The server owns the requirement numbers (plannedHours / totalRequiredHours);
 * this only splits the already-computed total into the parts a student can act
 * on when the plan exceeds the degree quota (e.g. 192 of 185 ש״ש): hours
 * already completed, locked mandatory courses on the board (they cannot be
 * removed), and flexible courses — the only part that can shrink. Any
 * remainder the placements cannot account for (unknown hours, unnamed
 * completed courses the server credited) is reported as `otherHours` so the
 * parts always reconcile with the total instead of silently not summing up.
 */

export type QuotaPlacement = {
  courseId: string
  /** Weekly hours, or null when the catalog carries none. */
  hours: number | null
  /** Mandatory courses are locked: the board offers no removal for them. */
  isMandatory: boolean
}

export type QuotaOverflowBreakdown = {
  /** planned + completed, as shown on the badge. */
  totalHours: number
  requiredHours: number
  /** totalHours - requiredHours (> 0 by construction). */
  overflowHours: number
  /** Credit already earned outside the board. */
  completedHours: number
  /** Locked mandatory placements on the board. */
  lockedMandatoryHours: number
  lockedMandatoryCount: number
  /** Non-mandatory placements — the only removable part. */
  flexibleHours: number
  flexibleCount: number
  /** Remainder not attributable to a named placement (may be 0). */
  otherHours: number
  /** Placements whose hours are unknown, so the split is partial. */
  unknownHoursCount: number
}

const round1 = (value: number): number => Math.round(value * 10) / 10

export function buildQuotaOverflowBreakdown(input: {
  plannedHours: number
  completedHours: number
  totalRequiredHours: number
  placements: readonly QuotaPlacement[]
}): QuotaOverflowBreakdown | null {
  const totalHours = round1(input.plannedHours + input.completedHours)
  const overflowHours = round1(totalHours - input.totalRequiredHours)
  if (!(overflowHours > 0) || !(input.totalRequiredHours > 0)) return null

  let lockedMandatoryHours = 0
  let flexibleHours = 0
  let unknownHoursCount = 0
  const lockedIds = new Set<string>()
  const flexibleIds = new Set<string>()
  for (const placement of input.placements) {
    if (placement.hours == null) {
      unknownHoursCount += 1
    } else if (placement.isMandatory) {
      lockedMandatoryHours += placement.hours
    } else {
      flexibleHours += placement.hours
    }
    ;(placement.isMandatory ? lockedIds : flexibleIds).add(placement.courseId)
  }

  const completedHours = round1(Math.max(0, input.completedHours))
  const locked = round1(lockedMandatoryHours)
  const flexible = round1(flexibleHours)
  return {
    totalHours,
    requiredHours: input.totalRequiredHours,
    overflowHours,
    completedHours,
    lockedMandatoryHours: locked,
    lockedMandatoryCount: lockedIds.size,
    flexibleHours: flexible,
    flexibleCount: flexibleIds.size,
    otherHours: round1(totalHours - completedHours - locked - flexible),
    unknownHoursCount,
  }
}
