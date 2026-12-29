/**
 * C1/C2 — the bounded, user-selectable ALTERNATIVE SET.
 *
 * The engine already retains several validated, deduplicated combinations and
 * knows which of them are Pareto non-dominated. Until now exactly one reached
 * the user. This module turns the retained set into something a person can
 * actually compare and choose between, under one rule:
 *
 *   an alternative is offered only if choosing it would be a legitimate
 *   decision — never merely to fill a UI.
 *
 * So an exposed alternative is validated, applyable, distinct, non-dominated,
 * and built under the SAME hard constraints, completed-course state,
 * distribution policy, profile version and evidence snapshot as every other.
 * A dominated plan is worse on some confirmed preference and better on none, so
 * it is excluded: offering it would invite a strictly worse choice.
 *
 * `balanced` / `compact` / topic / project / laboratory are planning INPUTS,
 * not identities. Labels here are derived from what a plan actually contains.
 */
import { createHash } from 'crypto';
import type { PlanCandidate } from './candidate_set';
import type { ConstraintModel } from './planner_types';
import { placedCourseIds } from './planner_types';
import type { AssistantLocale } from '../../shared/planner/conversation-wire';
import { TOPIC_INTEREST_LABELS_HE, TOPIC_INTEREST_LABELS_EN } from './preference_elicitation';
import { workloadOf as augmentedWorkloadOf } from './workload';
import {
  planAxisScores, gradeAxisRankScore, marketAxisRankScore, axisWeightTier,
  MARKET_DEMAND_LEVEL_LABELS_HE, MARKET_ESTIMATE_DISCLAIMER_HE,
  type PlanAxisScores, type AxisWeights,
} from './plan_axis_scores';
import { axisProfileOf } from './course_evidence_scoring';
import type { TopicId } from './course_topics';
import { GATEWAY_CATEGORY_ID, gatewayAssessmentNoteHe } from './gateway_assessment';

/** Repository-established bound: `DEFAULT_MAX_CANDIDATES`. */
export const MAX_EXPOSED_ALTERNATIVES = 3;

export interface AlternativeSemester {
  semesterId: string;
  courseIds: string[];
}

export type DifferenceKind = 'adds' | 'removes' | 'moves' | 'peak_hours' | 'active_periods' | 'grade_average' | 'gateway_assessment' | 'market_demand';

export interface PlanDifference {
  kind: DifferenceKind;
  textHe: string;
  /** Course ids relevant to this difference (adds / removes / moves). */
  courseIds?: string[];
}

/**
 * The window new courses may land in: the degree years the student asked to
 * plan (when scoped) and, by default, strictly AFTER the current semester.
 * When the student explicitly asked to plan from a given semester
 * (`fromSemesterId` — "מג׳-ב׳ והלאה", or the current semester itself), that
 * semester is the exact lower bound instead: new courses may land in it,
 * never before it. A course the student already placed in a semester is
 * never "new" there, so committed placements before the bound stay untouched.
 */
export interface AlternativeWindow {
  committedPlacements: ReadonlyMap<string, readonly string[]>;
  scopeYears?: readonly number[];
  currentSemesterId?: string | null;
  /** Explicit lower bound semester (inclusive); replaces the after-current default. */
  fromSemesterId?: string | null;
}

export const semesterOrdinal = (semesterId: string): number | null => {
  const slot = /^year_(\d+)_semester_([ab])$/.exec(semesterId);
  return slot ? Number(slot[1]) * 2 + (slot[2] === 'b' ? 1 : 0) : null;
};

/** New placements of one plan that fall outside the allowed window. */
export function placementsOutsideWindow(
  semesters: readonly AlternativeSemester[],
  window: AlternativeWindow,
): Array<{ course_id: string; semester_id: string }> {
  const currentOrdinal = window.currentSemesterId ? semesterOrdinal(window.currentSemesterId) : null;
  const fromOrdinal = window.fromSemesterId ? semesterOrdinal(window.fromSemesterId) : null;
  return semesters.flatMap(({ semesterId, courseIds }) => {
    const ordinal = semesterOrdinal(semesterId);
    const outsideScope = Boolean(window.scopeYears?.length)
      && !window.scopeYears!.includes(Number(/^year_(\d+)_/.exec(semesterId)?.[1] ?? 0));
    // An explicit from-semester is the exact bound (inclusive); without one,
    // the default excludes the current semester and everything before it.
    const beforeWindow = ordinal !== null && (fromOrdinal !== null
      ? ordinal < fromOrdinal
      : currentOrdinal !== null && ordinal <= currentOrdinal);
    if (!outsideScope && !beforeWindow) return [];
    return [...new Set(courseIds)]
      .filter((courseId) => !window.committedPlacements.get(courseId)?.includes(semesterId))
      .map((course_id) => ({ course_id, semester_id: semesterId }));
  });
}

/**
 * Hard filter before exposure: an alternative that places a new course before
 * the window (current/past by default, or before an explicit from-semester)
 * or outside the requested years is dropped, never
 * shown as-is. The recommended alternative is filtered too — the caller
 * keeps its own validated draft, so dropping extras never empties the set.
 */
export function alternativesInWindow<T extends { semesters: AlternativeSemester[] }>(
  alternatives: readonly T[],
  window: AlternativeWindow,
): T[] {
  return alternatives.filter((alternative) => placementsOutsideWindow(alternative.semesters, window).length === 0);
}

export interface PlanAlternative {
  /** Stable candidate id — the Apply target, never an array position. */
  candidateId: string;
  normalizedIdentity: string;
  /** The default the engine recommends. Exactly one alternative carries it. */
  recommended: boolean;
  applyable: boolean;
  /** The COMPLETE plan, so the client never reconstructs one from difference text. */
  semesters: AlternativeSemester[];
  /** Identical across the set — proof they answer the same question. */
  constraintFingerprint: string;
  profileVersion: number;
  snapshotId: string;
  nonDominated: boolean;
  composedUtility: number;
  objectiveScores: Array<{ objectiveId: string; normalized: number }>;
  /** Short, factual, derived from the plan — never a planning-input name. */
  labelHe: string;
  /** Factual differences against the recommended alternative — plain Hebrew strings (backward compat). */
  differencesHe: string[];
  /** Structured version of the same differences, for richer UI rendering. */
  differences: PlanDifference[];
  /** Per-axis comparison (grade average + coverage; directional market estimate). */
  axisScores: PlanAxisScores;
  workload: {
    peakHours: number; totalHours: number; activePeriods: number;
    /** True when a counted course has no known hours — the numbers are a floor, not exact. */
    partial: boolean;
    unknownCourseIds: string[];
  };
}

/**
 * A stable digest of everything that must be IDENTICAL for two plans to be
 * comparable alternatives rather than answers to different questions.
 */
export function constraintFingerprint(input: {
  model: ConstraintModel;
  completedCourseIds: readonly string[];
  distributionPolicy?: string;
  profileVersion: number;
}): string {
  const m = input.model;
  const parts = {
    required: m.degreeRequiredHours ?? null,
    maxPerSemester: m.maxHoursPerSemester ?? null,
    hardCap: m.hardCap ?? null,
    wanted: [...(m.mustIncludeCourseIds ?? [])].sort(),
    excluded: [...(m.disallowedCourseIds ?? [])].sort(),
    pinned: [...(m.pinnedCourseIds ?? [])].sort(),
    completed: [...input.completedCourseIds].sort(),
    policy: input.distributionPolicy ?? 'neutral',
    profileVersion: input.profileVersion,
    // Unnamed completions (e.g. how many שער רוח courses) change hard category requirements, so a
    // proposal built on another count must not apply. Added only when present: fingerprints of plans
    // without them are unchanged.
    ...(Object.keys(m.academicProgress?.unidentifiedCompletedByCategory ?? {}).length
      ? { unnamedCompleted: Object.entries(m.academicProgress!.unidentifiedCompletedByCategory).sort() }
      : {}),
  };
  return `cf_${createHash('sha256').update(JSON.stringify(parts), 'utf8').digest('hex').slice(0, 16)}`;
}

const semestersOf = (c: PlanCandidate): AlternativeSemester[] =>
  Object.entries(c.state.semesters)
    .map(([semesterId, courseIds]) => ({ semesterId, courseIds: [...new Set(courseIds)].sort() }))
    .sort((a, b) => (a.semesterId < b.semesterId ? -1 : 1));

const coursesOf = (c: PlanCandidate) => [...new Set(placedCourseIds(c.state))].sort();

/**
 * Workload on the augmented-board basis (workload.ts): the candidate's
 * semesters plus the existing placements that survive it, so a semester the
 * student already loaded is not hidden behind the newly added hours, and a
 * course without known hours marks the result partial instead of counting 0.
 */
function workloadOf(
  c: PlanCandidate,
  model: ConstraintModel,
  existingBySemester?: ReadonlyMap<string, readonly string[]>,
) {
  return augmentedWorkloadOf(
    Object.entries(c.state.semesters).map(([semesterId, courseIds]) => ({ semesterId, courseIds })),
    (id) => model.profiles.get(id)?.hours ?? null,
    existingBySemester,
  );
}

/** Human wording for an objective, used only when the plan actually leads on it. */
function objectiveLabelHe(objectiveId: string, topicIds: readonly TopicId[], locale: AssistantLocale): string | undefined {
  const t = (he: string, en: string) => locale === 'en' ? en : he;
  const topicLabels = locale === 'en' ? TOPIC_INTEREST_LABELS_EN : TOPIC_INTEREST_LABELS_HE;
  if (objectiveId === 'prefer_project_courses') return t('יותר קורסים פרויקטליים', 'More project courses');
  if (objectiveId === 'prefer_laboratory_courses') return t('יותר קורסים עם מעבדה', 'More laboratory courses');
  if (objectiveId === 'prefer_topic_alignment') {
    const names = topicIds.map((t) => topicLabels[t]).filter(Boolean);
    return names.length ? t(`יותר קורסים בתחום ${names.join(', ')}`, `More courses in ${names.join(', ')}`) : undefined;
  }
  if (objectiveId === 'avoid_topic_exposure') {
    const names = topicIds.map((t) => topicLabels[t]).filter(Boolean);
    return names.length ? t(`פחות חשיפה מוכחת לתחום ${names.join(', ')}`, `Less verified exposure to ${names.join(', ')}`) : undefined;
  }
  return undefined;
}

/**
 * A factual label: what this plan leads on among the OFFERED set.
 *
 * Leading on every active objective is described as a combination; leading on
 * exactly one names that one; leading on none falls back to a neutral ordinal,
 * because inventing a distinction the facts do not support would be worse than
 * saying nothing.
 */
function labelFor(
  index: number,
  scores: number[][],
  objectiveIds: string[],
  topicIds: readonly TopicId[],
  used: Set<string>,
  locale: AssistantLocale,
): string {
  const ordinal = locale === 'en' ? `Alternative ${index + 1}` : `חלופה ${index + 1}`;
  const mine = scores[index] ?? [];
  const leads = objectiveIds
    .map((id, k) => ({ id, k }))
    // A STRICT advantage over EVERY other offered plan. Merely tying on an
    // objective is not a distinguishing feature: two plans holding the same
    // project course would otherwise both claim the project headline, and a
    // label that does not distinguish is worse than a neutral one.
    .filter(({ k }) => mine[k] !== undefined && scores.every((other, j) => j === index || mine[k] > (other[k] ?? 0)));

  const names = leads.map(({ id }) => objectiveLabelHe(id, topicIds, locale)).filter((n): n is string => !!n);
  const label = names.length === 1 ? names[0]
    : names.length > 1 ? locale === 'en' ? `Combination: ${names.join(' and ')}` : `שילוב: ${names.join(' ו')}`
    : ordinal;
  // Last resort: never render the same headline twice. The factual differences
  // carry the real distinction in that case.
  return used.has(label) ? ordinal : label;
}

/** Factual differences against the recommended plan — derived, never authored. */
function computeDifferences(
  candidate: PlanCandidate,
  recommended: PlanCandidate,
  model: ConstraintModel,
  existingBySemester: ReadonlyMap<string, readonly string[]> | undefined,
  locale: AssistantLocale,
): PlanDifference[] {
  if (candidate.id === recommended.id) return [];
  const diffs: PlanDifference[] = [];
  const mine = coursesOf(candidate);
  const theirs = coursesOf(recommended);
  const t = (he: string, en: string) => locale === 'en' ? en : he;
  const name = (id: string) => model.profiles.get(id)?.name_he ?? id;
  const display = (ids: string[]) => locale === 'en' ? ids.join(', ') : ids.map((c) => `${name(c)} (${c})`).join(', ');

  const added = mine.filter((c) => !theirs.includes(c));
  const removed = theirs.filter((c) => !mine.includes(c));
  if (added.length) diffs.push({
    kind: 'adds',
    textHe: t(`כולל ${display(added)}`, `Includes ${display(added)}`),
    courseIds: added,
  });
  if (removed.length) diffs.push({
    kind: 'removes',
    textHe: t(`לא כולל ${display(removed)}`, `Excludes ${display(removed)}`),
    courseIds: removed,
  });

  // A course kept but placed in a different period is a real, separate fact.
  const periodOf = (c: PlanCandidate, id: string) =>
    Object.entries(c.state.semesters).find(([, ids]) => ids.includes(id))?.[0];
  const moved = mine
    .filter((c) => theirs.includes(c))
    .filter((c) => periodOf(candidate, c) !== periodOf(recommended, c));
  if (moved.length) diffs.push({
    kind: 'moves',
    textHe: t(`מיקום שונה בסמסטר: ${display(moved)}`, `Different semester: ${display(moved)}`),
    courseIds: moved,
  });

  const a = workloadOf(candidate, model, existingBySemester);
  const b = workloadOf(recommended, model, existingBySemester);
  if (a.peakHours !== b.peakHours) {
    const partialNote = a.partial || b.partial ? t(' (חלקי — חסרות שעות לחלק מהקורסים)', ' (partial: hours missing for some courses)') : '';
    diffs.push({ kind: 'peak_hours', textHe: t(`עומס שיא ${a.peakHours} ש״ש לעומת ${b.peakHours} ש״ש${partialNote}`, `Peak load ${a.peakHours} weekly hours versus ${b.peakHours}${partialNote}`) });
  }
  if (a.activePeriods !== b.activePeriods) {
    diffs.push({ kind: 'active_periods', textHe: t(`${a.activePeriods} סמסטרים פעילים לעומת ${b.activePeriods}`, `${a.activePeriods} active semesters versus ${b.activePeriods}`) });
  }
  return diffs;
}

export interface BuildAlternativesInput {
  candidates: readonly PlanCandidate[];
  /** The candidate the engine selected — it must be the recommended alternative. */
  selectedId?: string;
  model: ConstraintModel;
  constraintFingerprint: string;
  snapshotId: string;
  profileVersion: number;
  objectiveIds: string[];
  topicIds?: readonly TopicId[];
  maxExposed?: number;
  /**
   * Existing placements that survive every candidate (workload.ts
   * `existingLoadBasis`), counted in each alternative's displayed load.
   */
  existingBySemester?: ReadonlyMap<string, readonly string[]>;
  /**
   * The student's stated axis weights, when ranking used them — enables the
   * Hebrew notes explaining that the grade / market emphasis steered the
   * order. The market note always carries the directional-estimate label.
   */
  axisWeights?: AxisWeights;
  locale?: AssistantLocale;
}

/**
 * Build the exposed set.
 *
 * Returns an EMPTY array unless at least two genuinely selectable alternatives
 * survive: one plan is a proposal, not a comparison, and presenting it as a
 * choice would be dishonest.
 */
export function buildPlanAlternatives(input: BuildAlternativesInput): PlanAlternative[] {
  const locale = input.locale ?? 'he';
  const t = (he: string, en: string) => locale === 'en' ? en : he;
  const disclaimer = t(MARKET_ESTIMATE_DISCLAIMER_HE, 'Directional estimate, not exact salary/job data');
  const max = Math.max(1, input.maxExposed ?? MAX_EXPOSED_ALTERNATIVES);

  // 1. Only legal, applyable, non-dominated, DISTINCT plans may be offered.
  const seen = new Set<string>();
  const eligible = input.candidates.filter((c) => {
    if (!c.valid || c.validationErrors.length) return false;
    if (c.nonDominated === false) return false;
    if (seen.has(c.normalizedIdentity)) return false;
    seen.add(c.normalizedIdentity);
    return true;
  });
  if (eligible.length < 2) return [];

  // 2. Bound deterministically: the recommendation always survives, then the
  //    extreme on each objective (a real reason to prefer it), then whatever
  //    differs most from what is already chosen. Never array order, never random.
  const recommended = eligible.find((c) => c.id === input.selectedId) ?? eligible[0];
  const vectorOf = (c: PlanCandidate) => c.objectiveScores?.map((s) => s.normalized) ?? [];
  const chosen: PlanCandidate[] = [recommended];

  for (let k = 0; k < input.objectiveIds.length && chosen.length < max; k++) {
    const best = eligible
      .filter((c) => !chosen.includes(c))
      .sort((a, b) =>
        ((vectorOf(b)[k] ?? 0) - (vectorOf(a)[k] ?? 0)) ||
        (a.normalizedIdentity < b.normalizedIdentity ? -1 : 1))[0];
    if (best && (vectorOf(best)[k] ?? 0) > (vectorOf(recommended)[k] ?? 0)) chosen.push(best);
  }

  const distance = (a: PlanCandidate, b: PlanCandidate) => {
    const x = new Set(coursesOf(a));
    const y = coursesOf(b);
    return y.filter((c) => !x.has(c)).length + coursesOf(a).filter((c) => !y.includes(c)).length;
  };
  while (chosen.length < max) {
    const next = eligible
      .filter((c) => !chosen.includes(c))
      .sort((a, b) =>
        (Math.min(...chosen.map((c) => distance(b, c))) - Math.min(...chosen.map((c) => distance(a, c)))) ||
        (a.normalizedIdentity < b.normalizedIdentity ? -1 : 1))[0];
    if (!next) break;
    chosen.push(next);
  }

  // 3. Present in the engine's own ranking order, so the recommendation reads
  //    first without the order itself carrying any other meaning.
  const ordered = chosen.slice().sort((a, b) => a.rank - b.rank);
  const scores = ordered.map(vectorOf);
  const topicIds = input.topicIds ?? [];
  const usedLabels = new Set<string>();

  // Grade-axis explanation: only when the student actually stated a weight
  // and this alternative leads on the evidenced historical average. The
  // recommended one says the emphasis helped rank it first; a non-recommended
  // leader says so plainly without claiming the overall ranking ignored it
  // (hard constraints / other objectives still outrank the axis).
  const gradeTier = axisWeightTier(input.axisWeights?.gradeAverage);
  const axisOf = (c: PlanCandidate) => planAxisScores(
    semestersOf(c), (id) => axisProfileOf(input.model.profiles.get(id)),
  );
  const gradeScoreOf = (c: PlanCandidate) => gradeAxisRankScore(axisOf(c).grade);
  const recommendedGrade = gradeScoreOf(recommended);
  const gradeNoteFor = (c: PlanCandidate): PlanDifference | null => {
    if (gradeTier === 'off') return null;
    const mine = gradeScoreOf(c);
    if (mine === null) return null;
    if (c.id === recommended.id) {
      const leads = ordered.every((other) => other.id === c.id
        || gradeScoreOf(other) === null || mine > gradeScoreOf(other)!);
      return leads && ordered.length > 1
        ? { kind: 'grade_average', textHe: t(`דורגה ראשונה גם כי ביקשת דגש על ממוצע הציונים (ממוצע היסטורי משוקלל ${mine.toFixed(1)})`, `Ranked first partly because you emphasized grade average (weighted historical average ${mine.toFixed(1)})`) }
        : null;
    }
    return recommendedGrade !== null && mine > recommendedGrade
      ? { kind: 'grade_average', textHe: t(`בציר הממוצע שביקשת להדגיש היא מובילה (${mine.toFixed(1)} לעומת ${recommendedGrade.toFixed(1)} במומלצת), אבל הדירוג הכולל שקל גם את שאר האילוצים`, `Leads on your grade-average preference (${mine.toFixed(1)} versus ${recommendedGrade.toFixed(1)} for the recommendation), but overall ranking also considered other constraints`) }
      : null;
  };

  // Market-axis explanation, same shape: only when the student stated a
  // market_demand weight and this alternative leads on the DIRECTIONAL
  // estimate. The disclaimer travels with every mention — the estimate is
  // never presented as a salary/jobs figure.
  const marketTier = axisWeightTier(input.axisWeights?.marketDemand);
  const marketScoreOf = (c: PlanCandidate) => marketAxisRankScore(axisOf(c).market);
  const recommendedMarket = marketScoreOf(recommended);
  const marketLevelHe = (c: PlanCandidate) => {
    const market = axisOf(c).market;
    return market.status === 'directional_estimate'
      ? (locale === 'en' ? { high: 'high', medium_high: 'medium-high', medium: 'medium' }[market.level] : MARKET_DEMAND_LEVEL_LABELS_HE[market.level]) : null;
  };
  const marketNoteFor = (c: PlanCandidate): PlanDifference | null => {
    if (marketTier === 'off') return null;
    const mine = marketScoreOf(c);
    if (mine === null) return null;
    if (c.id === recommended.id) {
      const leads = ordered.every((other) => other.id === c.id
        || marketScoreOf(other) === null || mine > marketScoreOf(other)!);
      return leads && ordered.length > 1
        ? { kind: 'market_demand', textHe: t(`דורגה ראשונה גם כי ביקשת דגש על ביקוש בשוק העבודה (הערכת ביקוש ${marketLevelHe(c)} — ${MARKET_ESTIMATE_DISCLAIMER_HE})`, `Ranked first partly because you emphasized labor-market demand (estimated demand ${marketLevelHe(c)} — ${disclaimer})`) }
        : null;
    }
    return recommendedMarket !== null && mine > recommendedMarket
      ? { kind: 'market_demand', textHe: t(`בציר שוק העבודה שביקשת להדגיש היא מובילה (הערכת ביקוש ${marketLevelHe(c)} לעומת ${marketLevelHe(recommended)} במומלצת — ${MARKET_ESTIMATE_DISCLAIMER_HE}), אבל הדירוג הכולל שקל גם את שאר האילוצים`, `Leads on your labor-market preference (estimated demand ${marketLevelHe(c)} versus ${marketLevelHe(recommended)} for the recommendation — ${disclaimer}), but overall ranking also considered other constraints`) }
      : null;
  };

  return ordered.map((c, i) => ({
    candidateId: c.id,
    normalizedIdentity: c.normalizedIdentity,
    recommended: c.id === recommended.id,
    applyable: true,
    semesters: semestersOf(c),
    constraintFingerprint: input.constraintFingerprint,
    profileVersion: input.profileVersion,
    snapshotId: input.snapshotId,
    nonDominated: c.nonDominated !== false,
    composedUtility: c.composedUtility ?? 0,
    objectiveScores: (c.objectiveScores ?? []).map((s) => ({
      objectiveId: s.objectiveId, normalized: s.normalized,
    })),
    labelHe: (() => {
      const label = labelFor(i, scores, input.objectiveIds, topicIds, usedLabels, locale);
      usedLabels.add(label);
      return label;
    })(),
    ...(() => {
      const note = gradeNoteFor(c);
      // שער רוח assessment note: verified paper preference explained, unknown
      // stated as "אין נתון הערכה" — on every alternative card that places one.
      const gatewayText = gatewayAssessmentNoteHe(
        [...new Set(coursesOf(c))]
          .map((id) => input.model.profiles.get(id))
          .filter((p) => p?.category_id === GATEWAY_CATEGORY_ID)
          .map((p) => ({ nameHe: p!.name_he ?? p!.course_id, courseId: p!.course_id, type: p!.gateway_assessment_type })),
        input.model.gatewayAssessmentTypes, locale,
      );
      const marketNote = marketNoteFor(c);
      const diffs = [
        ...(note ? [note] : []),
        ...(marketNote ? [marketNote] : []),
        ...(gatewayText ? [{ kind: 'gateway_assessment' as const, textHe: gatewayText }] : []),
        ...computeDifferences(c, recommended, input.model, input.existingBySemester, locale),
      ];
      return { differences: diffs, differencesHe: diffs.map((d) => d.textHe) };
    })(),
    axisScores: axisOf(c),
    workload: workloadOf(c, input.model, input.existingBySemester),
  }));
}
