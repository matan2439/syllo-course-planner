/**
 * Offline REVIEW-ONLY cumulative tier and action quote contract.
 * Not imported by routes, checkout, catalog, or the existing credit ledger.
 * All numbers are provisional design inputs, not production rates or entitlements.
 * Existing package v1/v2 rights are not reinterpreted.
 */
export const DRAFT_TIER_POLICY = 'cumulative-tier-proposal-v1' as const;
export const DRAFT_CREDIT_CAP_NANO_USD = 250_000_000;
export const DRAFT_QUOTE_TTL_MS = 5 * 60_000;
export const DRAFT_TIERS = {
  basic: { packageId: 'credits_small', balance: 10, nominalPriceCents: 699, rank: 1 },
  semester: { packageId: 'credits_medium', balance: 15, nominalPriceCents: 999, rank: 2 },
  degree: { packageId: 'credits_large', balance: 20, nominalPriceCents: 1299, rank: 3 },
} as const;
export type Tier = keyof typeof DRAFT_TIERS;
export const DRAFT_ACTIONS = {
  course_advice: { tier: 'basic', credits: 1, endpoint: 'course-planner' },
  semester_plan: { tier: 'semester', credits: 2, endpoint: 'conversation' },
  degree_plan: { tier: 'degree', credits: 3, endpoint: 'conversation' },
  degree_scenario: { tier: 'degree', credits: 4, endpoint: 'conversation' },
} as const satisfies Record<string, { tier: Tier; credits: number; endpoint: string }>;
export type Action = keyof typeof DRAFT_ACTIONS;
export type Endpoint = (typeof DRAFT_ACTIONS)[Action]['endpoint'];

/**
 * Fictional *future*, immutable, server-side grant projection. Never built from a
 * request body or inferred from existing catalog version/price/payment IDs.
 * A future transactional adapter must read both matching payment/lot links,
 * entitlement purchase terms, owner, revenue eligibility and revocation state.
 */
export type DraftGrant = Readonly<{
  lotId: string;
  paymentId: string;
  ownerId: string;
  linkedPaymentOwnerId: string;
  linkedPaymentLotId: string;
  rightsVersion: string;
  packageId: string;
  tier: Tier;
  sourceClass: 'purchased' | 'internal' | 'promotional' | 'subscription';
  environment: 'production' | 'sandbox';
  paidAndEligible: boolean;
  availableCredits: number;
}>;

export type ServerSelection = Readonly<{
  verifiedOwnerId: string;
  endpoint: string;
  requestedMode: unknown;
  /** Digest computed SERVER SIDE from the validated request & board/context revision. */
  requestDigest: string;
}>;

export type DraftQuote = Readonly<{
  id: string;
  ownerId: string;
  lotId: string;
  paymentId: string;
  policy: typeof DRAFT_TIER_POLICY;
  mode: Action;
  endpoint: Endpoint;
  requestDigest: string;
  tier: Tier;
  credits: number;
  maxProviderNanoUsd: number;
  expiresAtMs: number;
}>;

type Refusal = 'invalid_context' | 'mode_not_supported' | 'mode_endpoint_mismatch' |
  'no_draft_entitlement' | 'insufficient_eligible_balance' |
  'quote_mismatch' | 'quote_expired' | 'quote_already_used';
type Result<T> = { ok: true; value: T } | { ok: false; reason: Refusal };
const no = <T>(reason: Refusal): Result<T> => ({ ok: false, reason });
const validId = (id: unknown): id is string => typeof id === 'string' && id.length > 0;
const validDigest = (digest: unknown): digest is string => typeof digest === 'string' && /^[a-f0-9]{64}$/.test(digest);
const actionOf = (mode: unknown): Action | undefined =>
  typeof mode === 'string' && Object.prototype.hasOwnProperty.call(DRAFT_ACTIONS, mode) ? mode as Action : undefined;
const tierOf = (tier: unknown): Tier | undefined =>
  typeof tier === 'string' && Object.prototype.hasOwnProperty.call(DRAFT_TIERS, tier) ? tier as Tier : undefined;

function eligible(grant: DraftGrant, owner: string, requiredTier: Tier): boolean {
  const tier = tierOf(grant.tier);
  return !!tier && grant.rightsVersion === DRAFT_TIER_POLICY &&
    grant.packageId === DRAFT_TIERS[tier].packageId &&
    DRAFT_TIERS[tier].rank >= DRAFT_TIERS[requiredTier].rank &&
    grant.ownerId === owner && grant.linkedPaymentOwnerId === owner &&
    validId(grant.lotId) && validId(grant.paymentId) && grant.linkedPaymentLotId === grant.lotId &&
    grant.sourceClass === 'purchased' && grant.environment === 'production' &&
    grant.paidAndEligible === true &&
    Number.isSafeInteger(grant.availableCredits) && grant.availableCredits >= 0;
}

export function createDraftQuote(
  selection: ServerSelection, grants: readonly DraftGrant[], id: string, nowMs: number,
): Result<DraftQuote> {
  if (!validId(selection.verifiedOwnerId) || !validDigest(selection.requestDigest) ||
      !validId(id) || !Number.isSafeInteger(nowMs) || nowMs < 0 || nowMs > Number.MAX_SAFE_INTEGER - DRAFT_QUOTE_TTL_MS) {
    return no('invalid_context');
  }
  const mode = actionOf(selection.requestedMode);
  if (!mode) return no('mode_not_supported');
  const action = DRAFT_ACTIONS[mode];
  if (selection.endpoint !== action.endpoint) return no('mode_endpoint_mismatch');
  // Duplicate grant projections are malformed and must never be silently selected.
  if (new Set(grants.map(g => g.lotId)).size !== grants.length) return no('invalid_context');
  const allowed = grants.filter(g => eligible(g, selection.verifiedOwnerId, action.tier));
  if (!allowed.length) return no('no_draft_entitlement');
  // The earned-backing review (#270) currently supports one operation wholly
  // allocated to one purchased payment/lot. Do not bridge lower-tier lots,
  // assign rights from an exhausted higher tier, or pool fragmented balances.
  const lot = allowed.find(g => g.availableCredits >= action.credits);
  if (!lot) return no('insufficient_eligible_balance');
  return { ok: true, value: Object.freeze({
    id, ownerId: selection.verifiedOwnerId, lotId: lot.lotId, paymentId: lot.paymentId,
    policy: DRAFT_TIER_POLICY, mode, endpoint: action.endpoint, requestDigest: selection.requestDigest,
    tier: lot.tier, credits: action.credits,
    maxProviderNanoUsd: action.credits * DRAFT_CREDIT_CAP_NANO_USD,
    expiresAtMs: nowMs + DRAFT_QUOTE_TTL_MS,
  }) };
}

/**
 * Pure revalidation. Acceptance must load the immutable quote by id on the
 * server, then lock/recheck its actual payment and selected lot and consume
 * the quote while reserving the exact credits atomically. This function alone
 * neither reserves credits nor grants provider dispatch.
 */
export function recheckDraftQuote(
  quote: DraftQuote, selection: ServerSelection, grants: readonly DraftGrant[],
  nowMs: number, used: boolean,
): Result<DraftQuote> {
  if (!Number.isSafeInteger(nowMs) || nowMs < 0) return no('invalid_context');
  if (used) return no('quote_already_used');
  if (nowMs >= quote.expiresAtMs) return no('quote_expired');
  const mode = actionOf(selection.requestedMode);
  if (!mode || quote.policy !== DRAFT_TIER_POLICY ||
      selection.verifiedOwnerId !== quote.ownerId || mode !== quote.mode ||
      selection.endpoint !== quote.endpoint || selection.requestDigest !== quote.requestDigest ||
      quote.endpoint !== DRAFT_ACTIONS[mode].endpoint ||
      quote.credits !== DRAFT_ACTIONS[mode].credits ||
      quote.maxProviderNanoUsd !== quote.credits * DRAFT_CREDIT_CAP_NANO_USD) return no('quote_mismatch');
  const matching = grants.filter(g => g.lotId === quote.lotId && g.paymentId === quote.paymentId);
  if (matching.length !== 1 || matching[0].tier !== quote.tier ||
      !eligible(matching[0], quote.ownerId, DRAFT_ACTIONS[mode].tier)) return no('no_draft_entitlement');
  if (matching[0].availableCredits < quote.credits) return no('insufficient_eligible_balance');
  return { ok: true, value: quote };
}

// Conservative reviewed #265 short-context Standard safety-envelope rates,
// not the provider's actual billed price. Unknown model/tier/rate refuses.
export const DRAFT_RATE_CARD = Object.freeze({
  id: 'review-265-conservative-sol-standard',
  model: 'gpt-6-sol',
  serviceTier: 'default',
  inputNanoUsd: 2750, cachedInputNanoUsd: 220, outputNanoUsd: 11000,
  maxInput: 272_000, maxOutput: 4096, minOutput: 512,
});
export type AttemptExposure = Readonly<{
  attemptId: string;
  /** Settled known cost, or the entire pessimistic held cost on unknown/failure/release. */
  committedNanoUsd: number;
}>;

/** Accounting-only bound for EACH complete wire payload, including tools/history/retries. */
export function boundDraftAttempt(input: Readonly<{
  quote: DraftQuote;
  model: string;
  serviceTier: string;
  rateCardId: string;
  // Null is unverified; exact input count must be verified for these outgoing bytes.
  countedInput: number | null;
  requestedOutput: number;
  attemptId: string;
  wireDigest: string;
  commitments: readonly AttemptExposure[];
}>): { ok: true; heldNanoUsd: number; outputLimit: number } | { ok: false } {
  const { quote, model, serviceTier, rateCardId, countedInput, requestedOutput, attemptId, wireDigest, commitments } = input;
  const mode = actionOf(quote.mode);
  if (!mode || quote.policy !== DRAFT_TIER_POLICY ||
      quote.credits !== DRAFT_ACTIONS[mode].credits || quote.maxProviderNanoUsd !== quote.credits * DRAFT_CREDIT_CAP_NANO_USD ||
      model !== DRAFT_RATE_CARD.model || serviceTier !== DRAFT_RATE_CARD.serviceTier || rateCardId !== DRAFT_RATE_CARD.id ||
      countedInput === null || !Number.isSafeInteger(countedInput) || countedInput < 1 || countedInput > DRAFT_RATE_CARD.maxInput ||
      !Number.isSafeInteger(requestedOutput) || requestedOutput < DRAFT_RATE_CARD.minOutput ||
      !validId(attemptId) || !validDigest(wireDigest)) return { ok: false };
  const seen = new Set<string>();
  let committed = 0;
  for (const prior of commitments) {
    if (!validId(prior.attemptId) || seen.has(prior.attemptId) || prior.attemptId === attemptId ||
        !Number.isSafeInteger(prior.committedNanoUsd) || prior.committedNanoUsd < 0) return { ok: false };
    seen.add(prior.attemptId);
    committed += prior.committedNanoUsd;
    if (!Number.isSafeInteger(committed) || committed > quote.maxProviderNanoUsd) return { ok: false };
  }
  // Never assume a cache hit when authorizing a new send.
  const inputCost = countedInput * DRAFT_RATE_CARD.inputNanoUsd;
  const outputLimit = Math.min(DRAFT_RATE_CARD.maxOutput, requestedOutput,
    Math.floor((quote.maxProviderNanoUsd - committed - inputCost) / DRAFT_RATE_CARD.outputNanoUsd));
  if (outputLimit < DRAFT_RATE_CARD.minOutput) return { ok: false };
  return { ok: true, outputLimit, heldNanoUsd: inputCost + outputLimit * DRAFT_RATE_CARD.outputNanoUsd };
}

/** A valid exact terminal observation may settle less; uncertainty keeps full hold. */
export function settleDraftExposure(
  attemptId: string, heldNanoUsd: number, maxCountedInput: number, maxOutput: number,
  usage: { input: number; cached: number; output: number } | null,
): AttemptExposure {
  const full = { attemptId, committedNanoUsd: heldNanoUsd };
  if (!usage || !validId(attemptId) || !Number.isSafeInteger(heldNanoUsd) || heldNanoUsd < 0 ||
      !Number.isSafeInteger(maxCountedInput) || maxCountedInput < 1 || maxCountedInput > DRAFT_RATE_CARD.maxInput ||
      !Number.isSafeInteger(maxOutput) || maxOutput < DRAFT_RATE_CARD.minOutput || maxOutput > DRAFT_RATE_CARD.maxOutput ||
      !Number.isSafeInteger(usage.input) || usage.input < 1 || usage.input > maxCountedInput ||
      !Number.isSafeInteger(usage.cached) || usage.cached < 0 || usage.cached > usage.input ||
      !Number.isSafeInteger(usage.output) || usage.output < 0 || usage.output > maxOutput) return full;
  const cost = (usage.input - usage.cached) * DRAFT_RATE_CARD.inputNanoUsd +
    usage.cached * DRAFT_RATE_CARD.cachedInputNanoUsd + usage.output * DRAFT_RATE_CARD.outputNanoUsd;
  if (cost > heldNanoUsd) return full;
  return { attemptId, committedNanoUsd: cost };
}

/** Synthetic illustration only, standard public fee example (5% + $0.50). */
export function draftNominalEconomics(tier: Tier) {
  const item = DRAFT_TIERS[tier];
  return draftIllustrativeOfferEconomics(item.balance, item.nominalPriceCents);
}

/** Inform the already-prepaid student, without a purchase or monetary popup. */
export function draftAllowanceNotice(availableCredits: number, mode: unknown):
  {state: 'invalid' | 'insufficient' | 'near_limit' | 'within_allowance'; remainingAfter?: number} {
  const action = actionOf(mode);
  if (!action || !Number.isSafeInteger(availableCredits) || availableCredits < 0) return {state:'invalid'};
  const remainingAfter = availableCredits - DRAFT_ACTIONS[action].credits;
  if (remainingAfter < 0) return {state:'insufficient'};
  // Four is the largest provisional action quote. Display remaining balance;
  // this warning does not trigger auto-top-up, a charge, or a purchase.
  return {state:remainingAfter <= 4 ? 'near_limit' : 'within_allowance', remainingAfter};
}

/** Example fee contribution at a hypothetical allowance, before other costs. */
export function draftAllowanceEconomics(tier: Tier, units: number) {
  return draftIllustrativeOfferEconomics(units, DRAFT_TIERS[tier].nominalPriceCents);
}

/** Pure hypothetical offer calculator; no actual package or price mutation. */
export function draftIllustrativeOfferEconomics(units: number, nominalPriceCents: number) {
  if (!Number.isSafeInteger(units) || units < 1 || units > 1000 ||
      !Number.isSafeInteger(nominalPriceCents) || nominalPriceCents < 100 || nominalPriceCents > 100000) throw new RangeError('draft offer');
  const grossNanoUsd = nominalPriceCents * 10_000_000;
  const exampleNetNanoUsd = grossNanoUsd - grossNanoUsd / 20 - 500_000_000;
  const providerCeilingNanoUsd = units * DRAFT_CREDIT_CAP_NANO_USD;
  const remainder = exampleNetNanoUsd - providerCeilingNanoUsd;
  // Contribution as a fraction of example net receipts, not gross and not profit.
  return { grossNanoUsd, exampleNetNanoUsd, providerCeilingNanoUsd, illustrativeRemainderNanoUsd: remainder,
    contributionPercent: 100 * remainder / exampleNetNanoUsd };
}

/** Gross price floor in cents using only public illustrative 5% + 50c fee. */
export function draftIllustrativeGrossFloorCents(units: number, targetPercent: 55 | 60): number {
  if (!Number.isSafeInteger(units) || units < 1 || units > 1000 ||
      (targetPercent !== 55 && targetPercent !== 60)) throw new RangeError('draft floor');
  const remainingPercent = 100 - targetPercent;
  // Net = .95*gross - 50c; require net*(1-target) >= 25c*units.
  return Math.ceil((units * 25 * 100 + 50 * remainingPercent) * 100 / (remainingPercent * 95));
}
