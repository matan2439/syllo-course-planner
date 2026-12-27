/**
 * Staged production-shape dependency factory, NOT mounted in a route.
 * One instance per metered reply, exclusively inside withDurableResponsesClient.
 * Count endpoint is distinct, non-generative and documented free; the
 * generation leg still REQUIRES the prior durable attempt authorization.
 */
import { createHash } from 'node:crypto';
import { ReplyBudgetError, SOL_LIMITS, tokenCountPayload, type BudgetTransportDeps, type JsonObject } from './response_budget';

const RESPONSES = 'https://api.openai.com/v1/responses';
const INPUT_TOKENS = RESPONSES + '/input_tokens';
const COUNT_TIMEOUT_MS = 20_000;
const MAX_COUNT_RESPONSE_BYTES = 8192;

const record = (v: unknown): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v);
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const isInt = (v: unknown): v is number => typeof v==='number' && Number.isSafeInteger(v);

function countProjection(payload: unknown): JsonObject {
  const result=tokenCountPayload(payload);
  // The count endpoint cannot receive max_output_tokens. Auto-truncation can
  // depend on that value; refuse it rather than count a different context.
  if (result.truncation!==undefined && result.truncation!=='disabled') throw new ReplyBudgetError('unpriced_request');
  return result;
}

async function boundedCountBody(response: Response): Promise<unknown> {
  if (!response.body) throw new ReplyBudgetError('count_failed');
  const reader=response.body.getReader();
  const decoder=new TextDecoder();
  let bytes=0, text='';
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if (done) break;
      bytes+=value.byteLength;
      if (bytes>MAX_COUNT_RESPONSE_BYTES) throw new ReplyBudgetError('count_failed');
      text+=decoder.decode(value,{stream:true});
    }
    return JSON.parse(text+decoder.decode());
  } finally {
    // No raw error/body details in thrown results or logs.
    void reader.cancel().catch(()=>{});
  }
}

/** The only network seam; tests always inject a fake, never real provider I/O. */
export function createOpenAIResponsesWireDeps(apiKey: string, wire: typeof fetch = globalThis.fetch): BudgetTransportDeps & {apiKey:string} {
  if (typeof apiKey!=='string' || !apiKey || /[^\x21-\x7e]/.test(apiKey)) throw new Error('Invalid provider credential');
  const headers = () => new Headers({
    authorization: 'Bearer '+apiKey,
    'content-type':'application/json',
    accept:'application/json, text/event-stream',
  });
  let ticket: {hash:string; tokens:number} | undefined;
  let counting=false, sending=false, failed=false;

  const raw=async (url: typeof INPUT_TOKENS | typeof RESPONSES, body: string, signal: AbortSignal) => {
    if (signal.aborted) throw new Error('Provider request cancelled');
    // Fixed HTTPS origin/path, fixed auth header. Do not inherit caller headers
    // (Authorization, org/project, Cookie, host, proxy or retry config).
    const response=await wire(url,{method:'POST',headers:headers(),body,signal,
      redirect:'error',credentials:'omit',cache:'no-store'});
    if (signal.aborted || response.redirected || (response.url && response.url!==url) || !response.ok) {
      void response.body?.cancel().catch(()=>{});
      throw new Error('Provider request failed');
    }
    return response;
  };

  const count: BudgetTransportDeps['count']=async(payload,signal)=>{
    if (failed || counting || sending || ticket) throw new ReplyBudgetError('count_failed');
    counting=true;
    try {
      const counted=countProjection(payload);
      // Count-only path rejects rather than drops generation controls provided
      // directly to this function. The scoped guard passes its exact projection.
      if (Object.keys(counted).length!==Object.keys(payload).length) throw new ReplyBudgetError('count_failed');
      const body=JSON.stringify(counted);
      const combined=AbortSignal.any([AbortSignal.timeout(COUNT_TIMEOUT_MS),...(signal?[signal]:[])]);
      const response=await raw(INPUT_TOKENS,body,combined);
      if (!response.headers.get('content-type')?.includes('application/json')) {
        void response.body?.cancel().catch(()=>{});
        throw new ReplyBudgetError('count_failed');
      }
      const parsed=await boundedCountBody(response);
      if (combined.aborted || !record(parsed) || parsed.object!=='response.input_tokens'
          || !isInt(parsed.input_tokens) || parsed.input_tokens<0) throw new ReplyBudgetError('count_failed');
      const tokens=parsed.input_tokens;
      ticket={hash:digest(body),tokens};
      return tokens;
    } catch {
      failed=true; ticket=undefined;
      throw new ReplyBudgetError('count_failed');
    } finally { counting=false; }
  };

  // This ticket prevents accidental use without a successful matching local
  // count and re-use for a second wire send. It is NOT a spending permission
  // or provider-side attestation. Only upstream durable hold grants dispatch.
  const send=(async(input:Parameters<typeof fetch>[0],init?:Parameters<typeof fetch>[1])=>{
    if (failed || counting || sending || !ticket) throw new ReplyBudgetError('uncertain_usage');
    const current=ticket; ticket=undefined; sending=true;
    try {
      const req=new Request(input,init);
      if (req.url!==RESPONSES || req.method!=='POST' || !req.headers.get('content-type')?.includes('application/json')) {
        throw new ReplyBudgetError('unpriced_request');
      }
      const payload:unknown=await req.json();
      const projection=countProjection(payload);
      if (!record(payload) || payload.service_tier!=='default'
          || !isInt(payload.max_output_tokens) || payload.max_output_tokens<SOL_LIMITS.minOutput
          || payload.max_output_tokens>SOL_LIMITS.outputCeiling
          || current.tokens>SOL_LIMITS.maxShortInput
          || current.tokens*SOL_LIMITS.maxInputNanoUsdPerToken+payload.max_output_tokens*SOL_LIMITS.outputNanoUsdPerToken>SOL_LIMITS.budgetNanoUsd
          || digest(JSON.stringify(projection))!==current.hash) throw new ReplyBudgetError('unpriced_request');
      return await raw(RESPONSES,JSON.stringify(payload),req.signal);
    } catch {
      failed=true;
      throw new ReplyBudgetError('uncertain_usage');
    } finally { sending=false; }
  }) as typeof fetch;
  return {apiKey,count,send};
}
