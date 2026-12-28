/**
 * Offline-tested SDK/transport integration. Draft route wiring only.
 * The caller must supply its server-owned metered identity, an exact count
 * implementation, and a trusted single-attempt raw fetch (no retry wrapper).
 */
import { randomUUID } from 'node:crypto';
import OpenAI from 'openai';
import { usageCompatFetch } from './openai_usage_compat';
import { ReplyBudgetError, SOL_LIMITS, tokenCountPayload, type BudgetTransportDeps, type JsonObject } from './response_budget';
import type { ProviderBudgetStore, ProviderAttemptIdentity } from './provider_budget_store';

interface DurableDeps extends BudgetTransportDeps {
  store: ProviderBudgetStore;
  apiKey: string;
}

const deadlineMs = 240_000; // shorter than the DB's fixed five minute lease
const terminalTypes = new Set(['response.completed','response.incomplete','response.failed']);
const record = (v: unknown): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v);
const positiveInt = (v: unknown): v is number => Number.isSafeInteger(v) && Number(v) > 0;
// The SDK may otherwise loop repeatedly on a completed but empty provider
// output (observed up to maxTurns). Charge known provider cost, not user credit,
// and stop generation rather than spend the customer's risk allowance.
const hasMeaningfulOutput = (v: JsonObject) => Array.isArray(v.output) && v.output.some(item =>
  record(item) && (item.type==='function_call' ||
    (item.type==='message' && Array.isArray(item.content) && item.content.some(part=>record(part) &&
      ((part.type==='output_text' && typeof part.text==='string' && part.text.trim()) ||
      (part.type==='refusal' && typeof part.refusal==='string' && part.refusal.trim()))))));

/** One opaque run, no exposed run/attempt IDs and no client reuse across replies. */
export async function withDurableResponsesClient<T>(
  owner: { userId: string; operationId: string },
  deps: DurableDeps,
  execute: (client: OpenAI) => Promise<T>,
): Promise<T> {
  const identity = Object.freeze({ ...owner, runId: randomUUID() });
  const deadline = performance.now() + deadlineMs;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), deadlineMs);
  let stopped = false;
  let busy = false;
  let pending: ProviderAttemptIdentity | undefined;
  let closing: Promise<void> | undefined;

  // No retry or replacement identity after ambiguous acknowledgments.
  // An unsuccessful cleanup can never erase a DB hold or allow a send.
  const stop = () => {
    stopped = true;
    abort.abort();
    if (!closing) {
      closing = (async () => {
        try {
          if (pending) await deps.store.uncertain(pending);
        } finally {
          if (await deps.store.close(identity) !== 'closed') throw new Error('Provider run close unconfirmed');
        }
      })();
    }
    return closing;
  };
  const assertActive = (signal?: AbortSignal) => {
    if (stopped || abort.signal.aborted || signal?.aborted || performance.now() >= deadline) {
      throw new ReplyBudgetError('uncertain_usage');
    }
  };
  const guarded = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    assertActive();
    if (busy) throw new ReplyBudgetError('concurrent_dispatch');
    busy = true;
    try {
      const req = new Request(input,init);
      const url = new URL(req.url);
      const signal = AbortSignal.any([req.signal,abort.signal]);
      if (req.method !== 'POST' || url.origin !== 'https://api.openai.com'
          || url.pathname !== '/v1/responses' || url.search
          || !req.headers.get('content-type')?.includes('application/json')) throw new ReplyBudgetError('unpriced_request');
      let body: unknown;
      try { body = await req.json(); } catch { throw new ReplyBudgetError('unpriced_request'); }
      const countBody = tokenCountPayload(body);
      const payload = body as JsonObject;
      const requested = payload.max_output_tokens;
      if (requested !== undefined && !positiveInt(requested)) throw new ReplyBudgetError('unpriced_request');
      let count: number;
      try { count = await deps.count(countBody,signal); } catch { throw new ReplyBudgetError('count_failed'); }
      if (!Number.isSafeInteger(count) || count < 0) throw new ReplyBudgetError('count_failed');
      if (count > SOL_LIMITS.maxShortInput) throw new ReplyBudgetError('budget_exhausted');
      assertActive(signal);
      const id = Object.freeze({ ...identity, attemptId:randomUUID() });
      // Set pending BEFORE await: lost commit ack means the hold may exist.
      pending = id;
      const auth = await deps.store.authorize(id,count,requested);
      if (!auth.dispatchAllowed) {
        pending=undefined;
        throw new ReplyBudgetError(auth.status==='budget_exhausted'?'budget_exhausted':'uncertain_usage');
      }
      const hold=auth.hold;
      if (hold.runId!==id.runId || hold.attemptId!==id.attemptId || hold.operationId!==id.operationId || hold.userId!==id.userId
          || !positiveInt(hold.outputLimit) || hold.outputLimit<SOL_LIMITS.minOutput || hold.outputLimit>SOL_LIMITS.outputCeiling
          || (requested!==undefined && hold.outputLimit>requested)
          || hold.reservedNanoUsd!==count*SOL_LIMITS.maxInputNanoUsdPerToken+hold.outputLimit*SOL_LIMITS.outputNanoUsdPerToken
          || hold.reservedNanoUsd>SOL_LIMITS.budgetNanoUsd) throw new ReplyBudgetError('uncertain_usage');
      assertActive(signal);
      const headers=new Headers(req.headers);
      headers.delete('content-length');
      const response=await deps.send(req.url,{method:'POST',headers,signal,redirect:'error',
        body:JSON.stringify({...payload,service_tier:'default',max_output_tokens:hold.outputLimit})});
      if (!response.ok || !response.body) throw new ReplyBudgetError('uncertain_usage');

      const settle = async (value: unknown) => {
        const result=await deps.store.settle(id,value);
        if (result.status!=='settled') throw new ReplyBudgetError('uncertain_usage');
        pending=undefined;
        // A valid known-cost incomplete/failed response is a terminal stop.
        if (!record(value) || value.status!=='completed' || !hasMeaningfulOutput(value)) throw new ReplyBudgetError('uncertain_usage');
      };
      const type=response.headers.get('content-type')??'';
      if (type.includes('application/json')) {
        await settle(await response.clone().json());
        busy=false;
        return response;
      }
      if (!type.includes('text/event-stream')) throw new ReplyBudgetError('uncertain_usage');

      // Backpressure-aware passthrough. A terminal event is forwarded only
      // AFTER its cost is committed, and no other call until stream EOF.
      const reader=response.body.getReader();
      const decoder=new TextDecoder();
      let buffer='', terminal=false;
      const inspect=async (block: string) => {
        const data=block.split(/\r?\n/).filter(line=>line.startsWith('data:'))
          .map(line=>line.slice(5).trimStart()).join('\n');
        if (!data || data==='[DONE]') return;
        let event: unknown;
        try { event=JSON.parse(data); } catch { throw new ReplyBudgetError('uncertain_usage'); }
        if (record(event) && typeof event.type==='string' && terminalTypes.has(event.type)) {
          // A contradictory/multiple terminal frame stops the whole run.
          if (terminal) {
            await deps.store.settle(id,event.response);
            throw new ReplyBudgetError('uncertain_usage');
          }
          terminal=true;
          if (!record(event.response) || event.response.status!==event.type.slice('response.'.length)) {
            throw new ReplyBudgetError('uncertain_usage');
          }
          await settle(event.response);
        }
      };
      const stream=new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            const next=await reader.read();
            if (next.done) {
              buffer+=decoder.decode();
              if (buffer.trim()) await inspect(buffer);
              if (!terminal) throw new ReplyBudgetError('uncertain_usage');
              busy=false;
              controller.close();
              return;
            }
            buffer+=decoder.decode(next.value,{stream:true});
            const blocks=buffer.split(/\r?\n\r?\n/); buffer=blocks.pop()??'';
            for (const block of blocks) await inspect(block);
            // Bound malformed stream buffering; never silently ignore a frame.
            if (buffer.length>4_000_000) throw new ReplyBudgetError('uncertain_usage');
            controller.enqueue(next.value);
          } catch (error) {
            try { await stop(); } finally { void reader.cancel().catch(()=>{}); controller.error(error); }
          }
        },
        async cancel(reason) {
          try { await stop(); } finally { await reader.cancel(reason); }
        },
      });
      const outputHeaders=new Headers(response.headers); outputHeaders.delete('content-length');
      return new Response(stream,{status:response.status,statusText:response.statusText,headers:outputHeaders});
    } catch (error) {
      await stop();
      throw error;
    }
  }) as typeof fetch;
  try {
    if (await deps.store.open(identity)!=='opened') throw new ReplyBudgetError('uncertain_usage');
    assertActive();
    // The wrapper, not the caller, builds the client. Retry policy stays zero.
    // Usage sanitizer is outside the budget boundary, hence DB sees raw data.
    const client=new OpenAI({apiKey:deps.apiKey,baseURL:'https://api.openai.com/v1',
      maxRetries:0,fetch:usageCompatFetch(guarded)});
    return await execute(client);
  } finally {
    clearTimeout(timer);
    // Also attempts to close after lost open ack; preserves all unknown holds.
    await stop();
  }
}
