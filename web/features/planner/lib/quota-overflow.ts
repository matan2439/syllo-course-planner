/**
 * Degree-quota breakdown (display only), shown whether or not the plan is
 * over the quota.
 *
 * The server owns the requirement numbers (plannedHours / totalRequiredHours,
 * and for a proposal preview the validated degreeHours the badge is aligned
 * to); this only splits the already-computed total into traceable parts a
 * student can verify: credit already completed outside the board (including
 * entered prior hours / hours-only exemptions), unnamed completed credit the
 * server counted inside planned hours (e.g. a שער רוח course counted without
 * naming it), locked mandatory courses on the board, שער רוח courses on the
 * board, and other elective/flexible courses. Any remainder the placements
 * cannot account for is reported as `otherHours` so the parts always
 * reconcile with the total instead of silently not summing up — the same
 * total the board header, the AI proposal card and the assistant quote.
 */

export type QuotaPlacement = {
  courseId: string
  /** Weekly hours, or null when the catalog carries none. */
  hours: number | null
  /** Mandatory courses are locked: the board offers no removal for them. */
  isMandatory: boolean
  /** שער רוח (gateway) course, split out from the other flexible courses. */
  isGateway?: boolean
}

export type QuotaBreakdown = {
  /** planned + completed, as shown on the badge. */
  totalHours: number
  requiredHours: number
  /** totalHours - requiredHours; positive only when over the quota. */
  overflowHours: number
  /** requiredHours - totalHours, floored at 0. */
  remainingHours: number
  /** Credit already earned outside the board (incl. entered prior/exemption hours). */
  completedHours: number
  /**
   * Unnamed completed credit already inside the server planned hours
   * (e.g. שער רוח counted without naming the course); 0 when none/unknown.
   */
  unnamedCompletedHours: number
  /** Locked mandatory placements on the board. */
  lockedMandatoryHours: number
  lockedMandatoryCount: number
  /** שער רוח placements on the board (a subset of flexibleHours). */
  gatewayHours: number
  gatewayCount: number
  /** Non-mandatory placements — the only removable part. */
  flexibleHours: number
  flexibleCount: number
  /** Remainder not attributable to a named part (may be 0 or negative). */
  otherHours: number
  /** Placements whose hours are unknown, so the split is partial. */
  unknownHoursCount: number
}

/** Back-compat alias: the overflow-only view of the same breakdown. */
export type QuotaOverflowBreakdown = QuotaBreakdown

const round1 = (value: number): number => Math.round(value * 10) / 10

export function buildQuotaBreakdown(input: {
  plannedHours: number
  completedHours: number
  totalRequiredHours: number
  /** Unnamed completed hours already inside plannedHours; see completed-credit.ts. */
  unnamedCompletedHours?: number | null
  placements: readonly QuotaPlacement[]
}): QuotaBreakdown | null {
  if (!(input.totalRequiredHours > 0)) return null
  const totalHours = round1(input.plannedHours + input.completedHours)
  const overflowHours = round1(totalHours - input.totalRequiredHours)

  let lockedMandatoryHours = 0
  let flexibleHours = 0
  let gatewayHours = 0
  let unknownHoursCount = 0
  const lockedIds = new Set<string>()
  const flexibleIds = new Set<string>()
  const gatewayIds = new Set<string>()
  for (const placement of input.placements) {
    if (placement.hours == null) {
      unknownHoursCount += 1
    } else if (placement.isMandatory) {
      lockedMandatoryHours += placement.hours
    } else {
      flexibleHours += placement.hours
      if (placement.isGateway) gatewayHours += placement.hours
    }
    ;(placement.isMandatory ? lockedIds : flexibleIds).add(placement.courseId)
    if (!placement.isMandatory && placement.isGateway) gatewayIds.add(placement.courseId)
  }

  const completedHours = round1(Math.max(0, input.completedHours))
  const unnamed = round1(Math.max(0,
    typeof input.unnamedCompletedHours === 'number' && Number.isFinite(input.unnamedCompletedHours)
      ? input.unnamedCompletedHours
      : 0))
  const locked = round1(lockedMandatoryHours)
  const flexible = round1(flexibleHours)
  return {
    totalHours,
    requiredHours: input.totalRequiredHours,
    overflowHours,
    remainingHours: round1(Math.max(0, input.totalRequiredHours - totalHours)),
    completedHours,
    unnamedCompletedHours: unnamed,
    lockedMandatoryHours: locked,
    lockedMandatoryCount: lockedIds.size,
    gatewayHours: round1(gatewayHours),
    gatewayCount: gatewayIds.size,
    flexibleHours: flexible,
    flexibleCount: flexibleIds.size,
    otherHours: round1(totalHours - completedHours - unnamed - locked - flexible),
    unknownHoursCount,
  }
}

/** The breakdown only when the plan exceeds the quota; null within it. */
export function buildQuotaOverflowBreakdown(input: {
  plannedHours: number
  completedHours: number
  totalRequiredHours: number
  unnamedCompletedHours?: number | null
  placements: readonly QuotaPlacement[]
}): QuotaOverflowBreakdown | null {
  const breakdown = buildQuotaBreakdown(input)
  return breakdown && breakdown.overflowHours > 0 ? breakdown : null
}
