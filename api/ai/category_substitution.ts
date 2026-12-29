/**
 * category_substitution.ts — one-way category substitution accounting, shared
 * by every planner stage that counts courses toward a category minimum.
 *
 * Some programs record (as spec data) that a course from one category may
 * always be taken instead of a course from another, never the reverse — CS:
 * a core course instead of a CS elective. `validate_program_plan` (Python)
 * and its TypeScript port `recomputeRequirements` already count surplus
 * from-category courses beyond that category's own minimums toward the
 * to-category minimums, choosing the allocation that best satisfies the
 * to-category. The AI planner (buildConstraintModel / planner_goals /
 * planner_actions) counted each category from its own pool only, so a plan
 * the progress meter calls complete could still be judged incomplete by the
 * planner, which then added electives the student did not need.
 *
 * This module is the single implementation of that allocation so completed
 * recognition (academic_progress), placed-plan accounting (planner_goals)
 * and action enumeration cannot drift from the validate/progress semantics.
 * Nothing here knows a program, a category id, or a course id: substitutions
 * arrive as data derived from the board, exactly as in
 * requirements_recompute.
 */

export interface CategorySubstitution {
  fromCategoryId: string;
  toCategoryId: string;
}

/**
 * Derive the substitution list from board metadata, mirroring
 * recomputeRequirements: the categories block's `category_substitutions`
 * on new boards; boards shipped before it derive the same list from
 * `metadata.degree_rules` (`prerequisite_substitute` rules whose params
 * name distinct from/to categories, one-way, reverse not allowed).
 */
export function deriveCategorySubstitutions(
  categoriesBlock: any,
  degreeRules: unknown,
): CategorySubstitution[] {
  const fromBlock = categoriesBlock?.category_substitutions;
  if (Array.isArray(fromBlock) && fromBlock.length) {
    return fromBlock
      .filter((s: any) => typeof s?.from_category === 'string'
        && typeof s?.to_category === 'string'
        && s.from_category !== s.to_category)
      .map((s: any) => ({ fromCategoryId: s.from_category, toCategoryId: s.to_category }));
  }
  return (Array.isArray(degreeRules) ? degreeRules : [])
    .filter((rule: any) => rule?.kind === 'prerequisite_substitute'
      && typeof rule.params?.from_category === 'string'
      && typeof rule.params?.to_category === 'string'
      && rule.params.from_category !== rule.params.to_category
      && rule.params.one_way === true && rule.params.reverse_allowed === false)
    .map((rule: any) => ({
      fromCategoryId: rule.params.from_category,
      toCategoryId: rule.params.to_category,
    }));
}

/** Whether count/credits meet a category's minimums without exceeding its caps. */
export function categoryMinimumsMet(
  count: number,
  credits: number,
  minCount: number,
  minCredits: number | null | undefined,
  maxCount?: number | null,
  maxCredits?: number | null,
): boolean {
  return count >= minCount
    && (minCredits == null || credits >= minCredits)
    && (maxCount == null || count <= maxCount)
    && (maxCredits == null || credits <= maxCredits);
}

export interface SurplusAllocation {
  /** From-category course ids allocated to the to-category. */
  surplusIds: string[];
  /** Unnamed from-category completions allocated (count only, never credits). */
  surplusUnnamed: number;
  surplusCount: number;
  surplusCredits: number;
}

const round1 = (value: number): number => Math.round(value * 10) / 10;

/**
 * Best allocation of surplus from-category courses to a to-category,
 * mirroring validate_program_plan / recomputeRequirements: choose which
 * from-courses are retained for the from-category's own minimums (count and
 * credits) so the surplus best satisfies the to-category — satisfied first,
 * then progress toward its minimums, then effective credits, then count.
 * Unnamed from-completions first fill the retained count; only the rest is
 * surplus (count only, never credits).
 *
 * Callers gate on the validate conditions (from-category satisfied,
 * to-category not already satisfied); this returns null when no surplus
 * exists. Exact subset search over the from-courses (the CS core pool is
 * 13); beyond 22, retain the heaviest courses greedily, as validate does.
 */
export function bestSurplusAllocation(input: {
  /** Identified from-category courses available for allocation. */
  sourceIds: readonly string[];
  hoursOf: (id: string) => number;
  /** Unnamed from-category completions (count only). */
  sourceUnnamed?: number;
  sourceMinCount: number;
  sourceMinCredits: number | null;
  /** To-category totals before substitution. */
  targetCount: number;
  targetCredits: number;
  targetMinCount: number;
  targetMinCredits: number | null;
  targetMaxCount?: number | null;
  targetMaxCredits?: number | null;
}): SurplusAllocation | null {
  const named = [...input.sourceIds].sort();
  const unnamed = input.sourceUnnamed ?? 0;
  const hoursOf = input.hoursOf;

  // Retained-subset masks to consider. Exact search is a mask DP (subset
  // credit sums / counts) rather than rebuilding arrays per subset: this
  // runs inside the planner's hot scoring loop, not only once per validate.
  // Mask order and strict-improvement tie-breaking match validate exactly.
  const hours = named.map(hoursOf);
  const totalCredits = hours.reduce((sum, h) => sum + h, 0);
  let retainedMasks: number[];
  let subsetCredits: Float64Array | null = null;
  let subsetCounts: Uint8Array | null = null;
  if (named.length <= 22) {
    const size = 1 << named.length;
    subsetCredits = new Float64Array(size);
    subsetCounts = new Uint8Array(size);
    for (let mask = 1; mask < size; mask++) {
      const bit = 31 - Math.clz32(mask & -mask);
      const rest = mask ^ (1 << bit);
      subsetCredits[mask] = subsetCredits[rest] + hours[bit];
      subsetCounts[mask] = subsetCounts[rest] + 1;
    }
    retainedMasks = Array.from({ length: size }, (_, mask) => mask);
  } else {
    // Beyond exact search, validate retains the heaviest courses greedily;
    // that single retained set is the only option, no mask needed.
    const greedy: string[] = [];
    for (const id of [...named].sort((a, b) => hoursOf(b) - hoursOf(a))) {
      greedy.push(id);
      if (greedy.length + unnamed >= input.sourceMinCount
        && (input.sourceMinCredits === null
          || greedy.reduce((sum, c) => sum + hoursOf(c), 0) >= input.sourceMinCredits)) break;
    }
    if (greedy.length + unnamed < input.sourceMinCount) return null;
    if (input.sourceMinCredits !== null
      && greedy.reduce((sum, c) => sum + hoursOf(c), 0) < input.sourceMinCredits) return null;
    const greedySet = new Set(greedy);
    const surplusIds = named.filter((id) => !greedySet.has(id));
    const surplusUnnamed = Math.max(0,
      unnamed - Math.max(0, input.sourceMinCount - greedy.length));
    if (!surplusIds.length && !surplusUnnamed) return null;
    return {
      surplusIds,
      surplusUnnamed,
      surplusCount: surplusIds.length + surplusUnnamed,
      surplusCredits: round1(surplusIds.reduce((sum, c) => sum + hoursOf(c), 0)),
    };
  }

  let best: {
    score: [boolean, number, number, number];
    retainedMask: number;
    surplusUnnamed: number;
    surplusCredits: number;
  } | null = null;
  for (const retainedMask of retainedMasks) {
    const retainedCount = subsetCounts
      ? subsetCounts[retainedMask]
      : named.filter((_, i) => retainedMask & (1 << i)).length;
    const retainedCredits = subsetCredits
      ? subsetCredits[retainedMask]
      : named.reduce((sum, _, i) => sum + (retainedMask & (1 << i) ? hours[i] : 0), 0);
    if (retainedCount + unnamed < input.sourceMinCount) continue;
    if (input.sourceMinCredits !== null && retainedCredits < input.sourceMinCredits) continue;
    const surplusCountNamed = named.length - retainedCount;
    const surplusUnnamed = Math.max(0,
      unnamed - Math.max(0, input.sourceMinCount - retainedCount));
    if (!surplusCountNamed && !surplusUnnamed) continue;
    const surplusCredits = round1(totalCredits - retainedCredits);
    const effectiveCount = input.targetCount + surplusCountNamed + surplusUnnamed;
    const effectiveCredits = round1(input.targetCredits + surplusCredits);
    const satisfied = categoryMinimumsMet(
      effectiveCount, effectiveCredits,
      input.targetMinCount, input.targetMinCredits,
      input.targetMaxCount, input.targetMaxCredits,
    );
    const progress = Math.min(
      effectiveCount / Math.max(input.targetMinCount, 1),
      input.targetMinCredits ? effectiveCredits / input.targetMinCredits : 1,
      1,
    );
    const score: [boolean, number, number, number] =
      [satisfied, progress, effectiveCredits, effectiveCount];
    if (!best || score.some((value, i) => value !== best!.score[i]
      && (value as number) > (best!.score[i] as number)
      && score.slice(0, i).every((v, j) => v === best!.score[j]))) {
      best = { score, retainedMask, surplusUnnamed, surplusCredits };
    }
  }
  if (!best) return null;
  const surplusIds = named.filter((_, i) => !(best!.retainedMask & (1 << i)));
  return {
    surplusIds,
    surplusUnnamed: best.surplusUnnamed,
    surplusCount: surplusIds.length + best.surplusUnnamed,
    surplusCredits: best.surplusCredits,
  };
}
