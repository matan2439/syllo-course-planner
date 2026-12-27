/**
 * Early, offline-tested provider boundary for a single purchased Syllo reply.
 * Not a launch approval: integrate behind an operation-level durable authorization
 * and validate the real metering path before enabling paid traffic.
 *
 * Use integer nano-USD (1 USD = 1e9 units). GPT-6 Sol standard pricing checked
 * 2026-12-27: $2/M input, $2.50/M cache writes, $0.20/M cached, $10/M output.
 * Reserve at the highest input price plus 10% regional cushion; refuse long
 * context and unknown pricing tiers/models. No provider charge is inferred from
 * missing usage, no credit/refund decisions here.
 */
export const SOL_LIMITS = {
  model: 'gpt-6-sol',
  maxShortInput: 272_000,
  maxInputNanoUsdPerToken: 2_750,
  cachedInputNanoUsdPerToken: 220,
  outputNanoUsdPerToken: 11_000,
  budgetNanoUsd: 300_000_000,
  outputCeiling: 4_096,
  minOutput: 512,
} as const;

export type JsonObject = Record<string, unknown>;
const dict = (v: unknown): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v);
const positiveInt = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) > 0;
const nonnegativeInt = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) >= 0;
const COUNT_KEYS = new Set(['model','input','instructions','tools','tool_choice','parallel_tool_calls','reasoning','text','truncation']);
const GENERATION_KEYS = new Set(['include','stream','store','max_output_tokens','service_tier','temperature','top_p','prompt_cache_key']);

export class ReplyBudgetError extends Error {
  constructor(readonly reason: 'unpriced_request' | 'count_failed' | 'budget_exhausted' | 'uncertain_usage' | 'concurrent_dispatch') {
    super(`AI reply budget: ${reason}`);
    this.name = 'ReplyBudgetError';
  }
}

export interface Hold {
  readonly inputTokens: number;
  readonly outputLimit: number;
  readonly reservedNanoUsd: number;
}

export class ReplyBudget {
  private spent = 0;
  private pending: Hold | null = null;
  private blocked = false;
  constructor(readonly limitNanoUsd: number = SOL_LIMITS.budgetNanoUsd) {
    if (!positiveInt(limitNanoUsd) || limitNanoUsd > SOL_LIMITS.budgetNanoUsd) throw new Error('Unsupported reply budget');
  }
  get snapshot() {
    return { limitNanoUsd: this.limitNanoUsd, spentNanoUsd: this.spent,
      heldNanoUsd: this.pending?.reservedNanoUsd ?? 0, blocked: this.blocked };
  }
  reserve(inputTokens: number, requestedOutput?: number): Hold {
    if (this.blocked) throw new ReplyBudgetError('uncertain_usage');
    if (this.pending) throw new ReplyBudgetError('concurrent_dispatch');
    if (!nonnegativeInt(inputTokens) || inputTokens > SOL_LIMITS.maxShortInput) throw new ReplyBudgetError('budget_exhausted');
    if (requestedOutput !== undefined && !positiveInt(requestedOutput)) throw new ReplyBudgetError('unpriced_request');
    const inputCeiling = inputTokens * SOL_LIMITS.maxInputNanoUsdPerToken;
    const outputLimit = Math.min(
      requestedOutput ?? SOL_LIMITS.outputCeiling, SOL_LIMITS.outputCeiling,
      Math.floor((this.limitNanoUsd - this.spent - inputCeiling) / SOL_LIMITS.outputNanoUsdPerToken),
    );
    if (outputLimit < SOL_LIMITS.minOutput) throw new ReplyBudgetError('budget_exhausted');
    const hold = Object.freeze({ inputTokens, outputLimit, reservedNanoUsd: inputCeiling + outputLimit * SOL_LIMITS.outputNanoUsdPerToken });
    this.pending = hold;
    return hold;
  }
  /** Unknown or contradictory provider usage stays reserved and blocks the remainder of the run. */
  uncertain(hold: Hold) {
    if (hold === this.pending) this.blocked = true;
  }
  /** Conservative settlement: all noncached input at max cache-write rate, no optimistic discounts. */
  settle(hold: Hold, response: unknown): boolean {
    if (hold !== this.pending || this.blocked) return false;
    if (!dict(response) || response.model !== SOL_LIMITS.model || response.service_tier !== 'default' || !dict(response.usage)) {
      this.uncertain(hold); return false;
    }
    const u = response.usage;
    const input = u.input_tokens, output = u.output_tokens;
    const cached = dict(u.input_tokens_details) ? u.input_tokens_details.cached_tokens : undefined;
    if (!nonnegativeInt(input) || !nonnegativeInt(output) || input > hold.inputTokens || output > hold.outputLimit
      || (cached !== undefined && (!nonnegativeInt(cached) || cached > input))) {
      this.uncertain(hold); return false;
    }
    const cacheCount = typeof cached === 'number' ? cached : 0;
    const cost = (input - cacheCount) * SOL_LIMITS.maxInputNanoUsdPerToken
      + cacheCount * SOL_LIMITS.cachedInputNanoUsdPerToken + output * SOL_LIMITS.outputNanoUsdPerToken;
    if (cost > hold.reservedNanoUsd) { this.uncertain(hold); return false; }
    this.spent += cost;
    this.pending = null;
    // Incomplete/failed is a terminal stop even when usage is known; never start a further paid round-trip.
    if (response.status !== 'completed') this.blocked = true;
    return true;
  }
}

/** Only the current self-contained text/function-tool request shape; reject mutable provider references and hosted paid tools. */
const TEXT_ITEM_TYPES = new Set(['message','input_text','output_text','refusal','function_call','function_call_output','reasoning','summary_text']);
function plainTextInput(value: unknown): boolean {
  if (typeof value === 'string') return true;
  if (Array.isArray(value)) return value.every(plainTextInput);
  if (!dict(value)) return false;
  if ('type' in value && (typeof value.type !== 'string' || !TEXT_ITEM_TYPES.has(value.type))) return false;
  if ('content' in value && !plainTextInput(value.content)) return false;
  if ('output' in value && !plainTextInput(value.output)) return false;
  return true;
}
/** No explicit cache breakpoint/lifetime overrides, even if buried inside a tool schema. */
function hasCacheOverride(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasCacheOverride);
  return dict(value) && Object.entries(value).some(([k,v]) => k === 'prompt_cache_breakpoint'
    || k === 'prompt_cache_options' || k === 'prompt_cache_retention' || hasCacheOverride(v));
}
export function tokenCountPayload(payload: unknown): JsonObject {
  if (!dict(payload) || payload.model !== SOL_LIMITS.model || !('input' in payload)
      || (payload.service_tier !== undefined && payload.service_tier !== 'default')
      || Object.keys(payload).some(k => !COUNT_KEYS.has(k) && !GENERATION_KEYS.has(k))
      || !plainTextInput(payload.input) || hasCacheOverride(payload)
      || (payload.tools !== undefined && (!Array.isArray(payload.tools) || payload.tools.some(t => !dict(t) || t.type !== 'function')))) {
    throw new ReplyBudgetError('unpriced_request');
  }
  return Object.fromEntries(Object.entries(payload).filter(([key]) => COUNT_KEYS.has(key)));
}

export interface BudgetTransportDeps {
  /** Exact OpenAI input_tokens.count for precisely the same model, full input, instructions, schemas. */
  count: (payload: JsonObject, signal?: AbortSignal | null) => Promise<number>;
  /** The actual wire transport; tests inject a completely offline mock. */
  send: typeof fetch;
}

/**
 * Wrap the final Responses request BEFORE any usage sanitizer. Only this endpoint
 * can generate text; count and dispatch are injected. Retry attempts pass through
 * again and cannot reuse a reservation. No count fallback and no optimistic trim.
 */
export function budgetedResponsesFetch(budget: ReplyBudget, deps: BudgetTransportDeps): typeof fetch {
  return (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    if (req.method !== 'POST' || url.origin !== 'https://api.openai.com' || url.pathname !== '/v1/responses'
        || url.search || !req.headers.get('content-type')?.includes('application/json')) {
      throw new ReplyBudgetError('unpriced_request');
    }
    if (budget.snapshot.blocked) throw new ReplyBudgetError('uncertain_usage');
    if (budget.snapshot.heldNanoUsd) throw new ReplyBudgetError('concurrent_dispatch');
    let body: unknown;
    try { body = await req.json(); } catch { throw new ReplyBudgetError('unpriced_request'); }
    const countBody = tokenCountPayload(body);
    let count: number;
    try { count = await deps.count(countBody, req.signal); }
    catch { throw new ReplyBudgetError('count_failed'); }
    if (!nonnegativeInt(count)) throw new ReplyBudgetError('count_failed');
    const payload = body as JsonObject;
    const hold = budget.reserve(count, payload.max_output_tokens as number | undefined);
    // Explicitly pin Standard; provider may otherwise use a faster project default.
    const headers = new Headers(req.headers);
    headers.delete('content-length');
    let response: Response;
    try {
      response = await deps.send(req.url, { method: 'POST', headers, signal: req.signal,
        redirect: 'error', body: JSON.stringify({ ...payload, service_tier: 'default', max_output_tokens: hold.outputLimit }) });
    } catch (error) {
      budget.uncertain(hold);
      throw error;
    }
    if (!response.ok || !response.body) { budget.uncertain(hold); return response; }
    const type = response.headers.get('content-type') ?? '';
    if (type.includes('application/json')) {
      try { budget.settle(hold, await response.clone().json()); } catch { budget.uncertain(hold); }
      return response;
    }
    if (!type.includes('text/event-stream')) { budget.uncertain(hold); return response; }
    // Pass all bytes through unchanged; parse only terminal SSE events. If the
    // consumer disconnects or the stream never finishes, the reservation stays held.
    const decoder = new TextDecoder();
    let buffer = '';
    let terminal = false;
    const inspect = (block: string) => {
      const json = block.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
      if (!json || json === '[DONE]') return;
      try {
        const event = JSON.parse(json);
        if (['response.completed','response.incomplete','response.failed'].includes(event.type)) {
          if (!terminal) { terminal = true; budget.settle(hold, event.response); }
        }
      } catch { /* an invalid terminal cannot release funds */ }
    };
    const bodyStream = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        buffer += decoder.decode(chunk, { stream: true });
        const blocks = buffer.split(/\r?\n\r?\n/); buffer = blocks.pop() ?? '';
        for (const block of blocks) inspect(block);
        controller.enqueue(chunk);
      },
      flush() {
        buffer += decoder.decode();
        if (buffer.trim()) inspect(buffer);
        if (!terminal) budget.uncertain(hold);
      },
    }));
    const outputHeaders = new Headers(response.headers); outputHeaders.delete('content-length');
    return new Response(bodyStream, { status: response.status, statusText: response.statusText, headers: outputHeaders });
  }) as typeof fetch;
}
