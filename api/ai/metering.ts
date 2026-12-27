/**
 * metering.ts — one AI operation, from admission to "service delivered".
 *
 * Every paid-AI call is metered. There is no free quota for customers:
 *
 *   open    → anonymous: refused (401 AUTH_REQUIRED)
 *             signed in: RESERVE CREDITS_PER_OPERATION purchased credits, or
 *             refuse (402 INSUFFICIENT_CREDITS); billing_exempt developers pass
 *             as 'exempt' (recorded, nothing charged)
 *   deliver → a reply reached the user = SERVICE DELIVERED: the reservation
 *             becomes consumption (finalize_ai_credits)
 *   release → anything else (error, empty run, conflict): credits returned
 *
 * Delivery is decided server-side only. Billing failures fail CLOSED (503), except
 * in local development with no DATABASE_URL, where there is nothing to meter.
 * Which lots may be spent (never a customer's internal/dev lots) is enforced in SQL:
 * scripts/migrations/billing/005_billing_closeout.sql.
 */
import { randomUUID } from 'crypto';
import postgres from 'postgres';
import { waitUntil } from '@vercel/functions';
import { verifiedUserId } from './auth_session';
import { finalizeCredits, releaseCredits, reserveCredits, type BillingSql, type CreditsSql, type OperationUsage } from './credits';
import { PG_OPTS } from './_quota';
import { databaseUrl } from '../db_env';
import type { OwnerRequestLike, OwnerResponseLike } from './session_owner';
import type OpenAI from 'openai';
import { withDurableResponsesClient } from './agent/durable_responses_transport';
import { createOpenAIResponsesWireDeps } from './agent/openai_wire_deps';
import { createProviderBudgetStore } from './agent/provider_budget_store';
import { siteTermsAdmission, siteTermsRolloutEnabled } from '../legal/site_terms_rollout';
import { SOL_LIMITS } from './agent/response_budget';
import { CREDITS_PER_REPLY } from '../../shared/billing/pricing';

export const CREDITS_PER_OPERATION = CREDITS_PER_REPLY;
/** The metering unit in force; stored per operation (ai_operations.pricing_version default, billing/005). */
export const METERING_VERSION = 'v1-1credit-per-reply';

export interface MeteredOperation {
  /** How this operation is paid for. 'unmetered_dev' = local dev without a database. */
  funding: 'credits' | 'exempt' | 'unmetered_dev';
  /** Finalize before sending the result. Throws if consumption cannot be confirmed. */
  deliver(usage?: OperationUsage): Promise<void>;
  /** Add provider usage that arrived after a streamed reply was charged. */
  recordUsage?(usage: OperationUsage): Promise<void>;
  /** Not delivered. A no-op after successful deliver(). */
  release(reason?: string): Promise<void>;
}

export type MeterRefusal = 'auth_required' | 'insufficient' | 'unavailable' | 'terms_required' | 'terms_unavailable';

const UNMETERED_DEV: MeteredOperation = { funding: 'unmetered_dev', deliver: async () => {}, release: async () => {} };

// Not a serialized identity or request property. Only an operation actually
// admitted by this module can acquire a provider scope. Injected HTTP/body
// IDs, forged funding tags and detached copies cannot become capabilities.
type ProviderCapability = {
  userId: string; operationId: string; model: string; sql: CreditsSql;
  exempt: boolean; used: boolean; wire?: typeof fetch;
};
const providerCapabilities = new WeakMap<MeteredOperation, ProviderCapability>();

export async function withMeteredProviderClient<T>(
  meter: MeteredOperation, model: string,
  execute: (client: OpenAI | undefined) => Promise<T>,
): Promise<T> {
  if (meter === UNMETERED_DEV) {
    if (!localUnmeteredAgentAllowed()) throw new Error('Provider scope unavailable');
    return execute(undefined); // existing local no-DB development path
  }
  const cap = providerCapabilities.get(meter);
  if (!cap || cap.used || cap.model !== model) throw new Error('Provider scope unavailable');
  cap.used = true;
  const terms=await siteTermsAdmission(cap.sql,cap.userId);
  if(terms==='required' || terms==='unavailable')throw new Error('Site terms unavailable');
  if (cap.exempt) return execute(undefined); // existing server-verified developer exemption
  const apiKey = (process.env.OPENAI_API_KEY ?? '').trim();
  if (model !== SOL_LIMITS.model || !apiKey) throw new Error('Provider scope unavailable');
  const run=withDurableResponsesClient({userId:cap.userId,operationId:cap.operationId},
    {store:createProviderBudgetStore(cap.sql),...createOpenAIResponsesWireDeps(apiKey,cap.wire)},execute);
  // Keep the durable cleanup alive even when an HTTP client disconnects.
  waitUntil(run.catch(()=>{}));
  return run;
}

/** Existing local scripts without a database may still opt into local runs. */
export const localUnmeteredAgentAllowed = () => !siteTermsRolloutEnabled() && !deployed() && !(process.env.DATABASE_URL ?? '').trim();

let shared: BillingSql | null | undefined;
/** A small shared pool for billing calls; null when no DATABASE_URL (local dev). */
export function billingSql(): BillingSql | null {
  if (shared === undefined) {
    const url = databaseUrl();
    try {
      shared = url ? (postgres(url, { ...PG_OPTS, max: 3 }) as unknown as BillingSql) : null;
    } catch (err) {
      // A malformed DATABASE_URL is "not configured": callers fail closed (503), never 500.
      console.error('[billing] DATABASE_URL is not a valid connection string:', (err as Error).message);
      shared = null;
    }
  }
  return shared;
}

/** Deployed on Vercel (preview or production): metering is mandatory. */
const deployed = () => Boolean(process.env.VERCEL || process.env.VERCEL_ENV || process.env.NODE_ENV==='production');

export interface MeteringDeps {
  verifyUser?: (req: OwnerRequestLike, res: OwnerResponseLike) => Promise<string | null>;
  sql?: () => CreditsSql | null;
  deployed?: () => boolean;
  /** Test-only transport seam; deployed routes never supply it. */
  providerWire?: typeof fetch;
}

/** Admit one AI operation, or say why it must be refused. */
export async function openMeteredOperation(
  req: OwnerRequestLike,
  res: OwnerResponseLike,
  opts: { endpoint: string; model: string },
  deps: MeteringDeps = {},
): Promise<MeteredOperation | { refused: MeterRefusal }> {
  const sql = (deps.sql ?? billingSql)();
  if (!sql) return siteTermsRolloutEnabled() || (deps.deployed ?? deployed)() || Boolean((process.env.DATABASE_URL ?? '').trim())
    ? { refused: 'unavailable' } : UNMETERED_DEV;
  const userId = await (deps.verifyUser ?? verifiedUserId)(req, res);
  if (!userId) return { refused: 'auth_required' };
  const terms=await siteTermsAdmission(sql,userId);
  if(terms==='required')return {refused:'terms_required'};
  if(terms==='unavailable')return {refused:'terms_unavailable'};

  const operationId = randomUUID();
  let status: string;
  try {
    ({ status } = await reserveCredits(sql, {
      userId, operationId, credits: CREDITS_PER_OPERATION, endpoint: opts.endpoint, provider: 'openai', model: opts.model,
    }));
  } catch (error) {
    console.error('[metering] reserve failed:', (error as Error)?.constructor?.name, (error as Error)?.message);
    return { refused: 'unavailable' };
  }
  if (status === 'insufficient') return { refused: 'insufficient' };
  // Fresh random operation IDs cannot legitimately be replayed; an unknown
  // status must not construct an entitled operation.
  if (status !== 'applied' && status !== 'exempt') return { refused: 'unavailable' };

  // Settled exactly once. Vercel freezes the instance when the response ends, so
  // the settlement is also registered with waitUntil (a no-op outside Vercel);
  // callers that must charge BEFORE answering simply await deliver().
  let settlement: Promise<void> | null = null;
  let settledAction: 'finalize' | 'release' | null = null;
  const settle = (label: string, fn: () => Promise<void>): Promise<void> => {
    if (settlement) {
      if (label === 'finalize' && settledAction === 'release') {
        return Promise.reject(new Error('Credit reservation was released before delivery'));
      }
      return settlement;
    }
    settledAction = label as 'finalize' | 'release';
    settlement = fn().catch((error) => {
      console.error(`[metering] ${label} failed for ${operationId}:`, (error as Error)?.message);
      // A failed finalization must never authorize response delivery. The caller
      // can release the still-reserved operation; both SQL paths are idempotent.
      settlement = null;
      settledAction = null;
      throw error;
    });
    waitUntil(settlement.catch(() => {}));
    return settlement;
  };
  const meter: MeteredOperation = {
    funding: status === 'exempt' ? 'exempt' : 'credits',
    deliver: (usage = {}) => settle('finalize', async () => {
      const result = await finalizeCredits(sql, operationId, { model: opts.model, ...usage });
      if (result.status === 'released') throw new Error('Credit reservation was released before delivery');
    }),
    recordUsage: async (usage) => {
      await sql.unsafe(
        `UPDATE public.ai_operations SET input_tokens = $2, output_tokens = $3,
           cached_tokens = $4, provider_cost_usd = $5
         WHERE operation_id = $1 AND state = 'delivered'`,
        [operationId, usage.input_tokens ?? null, usage.output_tokens ?? null,
          usage.cached_tokens ?? null, usage.provider_cost_usd ?? null],
      );
    },
    release: (reason = 'not_delivered') => settle('release', async () => {
      await releaseCredits(sql, operationId);
      await sql.unsafe(
        "UPDATE public.ai_operations SET release_reason = $2 WHERE operation_id = $1 AND state = 'released'",
        [operationId, reason.slice(0, 200)],
      );
    }),
  };
  providerCapabilities.set(meter, {userId,operationId,model:opts.model,sql,exempt:status==='exempt',
    used:false,wire:deps.providerWire});
  return meter;
}

const REFUSALS: Record<MeterRefusal, { status: number; code: string; message_he: string }> = {
  auth_required: { status: 401, code: 'AUTH_REQUIRED', message_he: 'יש להתחבר (תפריט החשבון) כדי להשתמש בעוזר ה-AI.' },
  insufficient: { status: 402, code: 'INSUFFICIENT_CREDITS', message_he: 'אין מספיק קרדיטים. אפשר לרכוש קרדיטים מתפריט החשבון.' },
  terms_required: {status:428,code:'SITE_TERMS_REQUIRED',message_he:'יש לאשר את תנאי השימוש המעודכנים לפני השימוש בעוזר.'},
  terms_unavailable: {status:503,code:'SITE_TERMS_UNAVAILABLE',message_he:'לא ניתן לאמת את תנאי השימוש כרגע. נא לנסות שוב.'},
  unavailable: { status: 503, code: 'BILLING_UNAVAILABLE', message_he: 'לא ניתן לאמת קרדיטים כרגע. נא לנסות שוב.' },
};

/** The one wire shape every AI endpoint answers a refusal with. */
export function sendMeterRefusal(
  res: { status(code: number): { json(body: unknown): unknown } },
  refusal: MeterRefusal,
): void {
  const { status, ...body } = REFUSALS[refusal];
  res.status(status).json({ ok: false, ...body });
}
