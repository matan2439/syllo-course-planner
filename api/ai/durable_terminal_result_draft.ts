/** REVIEW ONLY. Explicit future idempotency/recovery seam. Default handlers
 * have no access dependency, so an explicit future key fails closed without
 * entering the legacy meter; ordinary v2 GET/POST/stream remain unchanged.
 * No provider, payment, runtime configuration or new API function. */
import {createHash} from 'node:crypto';
import type {VercelRequest,VercelResponse} from '@vercel/node';
import {conversationResponseSchema} from '../../shared/planner/conversation-wire';
import type {CreditsSql,BillingSql} from './credits';
import type {verifiedUserId} from './auth_session';

export type ResultEndpoint='conversation'|'course-planner';
export const MAX_DRAFT_RESULT_BYTES=256*1024;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HASH=/^[0-9a-f]{64}$/;
export const resultDigest=(text:string)=>createHash('sha256').update(text,'utf8').digest('hex');
function canonical(v:unknown):unknown{
 if(v===null||typeof v==='string'||typeof v==='boolean')return v;
 if(typeof v==='number'&&Number.isFinite(v))return v;
 if(Array.isArray(v))return v.map(canonical);
 if(typeof v==='object'&&v!==null){
  return Object.fromEntries(Object.entries(v).filter(([,x])=>x!==undefined).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,x])=>[k,canonical(x)]));
 }
 throw Error('invalid validated request');
}
/** Only after existing route schema parsing, NOT a caller-provided digest,
 * and independent of the quote's complete server academic-context digest. */
export function resultRequestDigest(endpoint:ResultEndpoint,parsed:unknown):string{
 return resultDigest(JSON.stringify([endpoint,canonical(parsed)]));
}
const validProgram=(x:unknown):x is string=>typeof x==='string'&&x.length>0&&x.length<=128&&x===x.trim();
const isKey=(x:unknown):x is string=>typeof x==='string'&&UUID.test(x);
export type TerminalResult={contentType:'application/json; charset=utf-8'|'text/plain; charset=utf-8';body:string};
export function validTerminalResult(endpoint:ResultEndpoint,result:TerminalResult):boolean{
 if(typeof result.body!=='string'||!result.body.trim()||Buffer.byteLength(result.body,'utf8')>MAX_DRAFT_RESULT_BYTES||
  // Do not store a representation whose UTF-8 round trip changes bytes.
  Buffer.from(result.body,'utf8').toString('utf8')!==result.body)return false;
 if(endpoint==='course-planner')return result.contentType==='text/plain; charset=utf-8';
 if(result.contentType!=='application/json; charset=utf-8')return false;
 try{
  const parsed=conversationResponseSchema.safeParse(JSON.parse(result.body));
  return parsed.success&&parsed.data.outcome!=='assistant_unavailable';
 }catch{return false;}
}
export type LookupInput={ownerId:string;endpoint:ResultEndpoint;programId:string;requestId:string;requestBodyDigest?:string};
export type LookupResult={state:'delivered';result:TerminalResult}|{state:'missing'|'conflict'|'pending'|'reconcile'|'released'|'unrecoverable'};
export interface TerminalResultReader{lookup(input:LookupInput):Promise<LookupResult>}
export interface ResultAccess {verifyUser:typeof verifiedUserId;reader:TerminalResultReader}
export class PostgresTerminalResultDraftReader implements TerminalResultReader{
 constructor(private readonly sql:CreditsSql){}
 async lookup(i:LookupInput):Promise<LookupResult>{
  if(!isKey(i.ownerId)||!isKey(i.requestId)||!validProgram(i.programId)||
   (i.requestBodyDigest!==undefined&&!HASH.test(i.requestBodyDigest)))return {state:'missing'};
  const rows=await this.sql.unsafe(`SELECT k.body_digest,k.operation_id,a.state AS active_state,a.result_digest AS active_digest,
     o.state AS operation_state,r.result_digest,r.content_type,r.body
     FROM revenue_evidence_private.future_result_requests k
     JOIN public.ai_operations o ON o.operation_id=k.operation_id AND o.user_id=k.owner_id
     LEFT JOIN revenue_evidence_private.future_active_runs a ON a.operation_id=k.operation_id
       AND a.owner_id=k.owner_id AND a.quote_id=k.quote_id AND a.endpoint=k.endpoint
     LEFT JOIN revenue_evidence_private.future_terminal_results r ON r.operation_id=k.operation_id
     WHERE k.owner_id=$1 AND k.endpoint=$2 AND k.program_id=$3 AND k.request_id=$4`,
    [i.ownerId,i.endpoint,i.programId,i.requestId]);
  if(!rows.length)return {state:'missing'};
  if(rows.length!==1)return {state:'unrecoverable'};
  const r=rows[0];
  if(i.requestBodyDigest!==undefined&&i.requestBodyDigest!==r.body_digest)return {state:'conflict'};
  if(r.active_state==='reconcile')return {state:'reconcile'};
  if(r.active_state==='released'&&r.operation_state==='released')return {state:'released'};
  if(r.active_state!=='delivered'||r.operation_state!=='delivered'){
   return r.operation_state==='delivered'||r.active_state==='delivered'?{state:'unrecoverable'}:{state:'pending'};
  }
  const result={contentType:r.content_type,body:r.body} as TerminalResult;
  if(!validTerminalResult(i.endpoint,result)||r.result_digest!==r.active_digest||r.result_digest!==resultDigest(result.body))return {state:'unrecoverable'};
  return {state:'delivered',result};
 }
}
/** Explicit marker is recognized even when disabled. Never fall through to
 * legacy meter after malformed future key or unconfirmed retrieval. GET lookup
 * needs a program_id; POST is validated by the existing real route first. */
export async function handleFutureResultDraft(req:VercelRequest,res:VercelResponse,endpoint:ResultEndpoint,
 access:ResultAccess|undefined,parsed?:{program_id:string}):Promise<boolean>{
 const query=req.query??{},queryKey=query.result_request_id,headerKey=req.headers?.['x-syllo-result-request-id'];
 if(queryKey===undefined&&headerKey===undefined)return false;
 res.setHeader('Cache-Control','private, no-store');
 const respond=(status:number,code:string)=>{res.status(status).json({ok:false,code});return true;};
 const isGet=req.method==='GET',isPost=req.method==='POST';
 if(!isGet&&!isPost)return respond(405,'FUTURE_RESULT_METHOD');
 const requestId=isGet?queryKey:headerKey,programId=isGet?query.program_id:parsed?.program_id;
 if(isGet&&headerKey!==undefined||isPost&&queryKey!==undefined||!isKey(requestId)||!validProgram(programId))return respond(400,'FUTURE_RESULT_REQUEST_INVALID');
 if(!access)return respond(503,'FUTURE_RESULT_OFF');
 try{
  const ownerId=await access.verifyUser(req,res);
  if(!ownerId||!isKey(ownerId))return respond(401,'AUTH_REQUIRED');
  const found=await access.reader.lookup({ownerId,endpoint,programId,requestId,
    ...(isPost?{requestBodyDigest:resultRequestDigest(endpoint,parsed)}:{})});
  switch(found.state){
   case 'missing':return respond(404,'FUTURE_RESULT_NOT_FOUND');
   case 'conflict':return respond(409,'FUTURE_REQUEST_CONFLICT');
   case 'pending':return respond(409,'FUTURE_RESULT_PENDING');
   case 'reconcile':return respond(409,'FUTURE_RESULT_RECONCILE');
   case 'released':return respond(410,'FUTURE_REQUEST_RELEASED');
   case 'unrecoverable':return respond(503,'FUTURE_RESULT_UNRECOVERABLE');
   case 'delivered':
    if(!validTerminalResult(endpoint,found.result))return respond(503,'FUTURE_RESULT_UNRECOVERABLE');
    res.setHeader('Content-Type',found.result.contentType);
    res.setHeader('X-Syllo-Result-Historical','true');
    res.status(200).end(found.result.body);
    return true;
  }
 }catch{return respond(503,'FUTURE_RESULT_UNAVAILABLE');}
}

/** Narrow structural identity of already reviewed #344/#348 binding.
 * No import of unregistered runtime or provider. Test harness supplies exact
 * pinned original reservation/ready RPC in one database transaction. */
export type FutureResultIdentity={quote:{id:string;ownerId:string;lotId:string;paymentId:string;policy:string;mode:string;endpoint:ResultEndpoint;
 requestDigest:string;credits:number;maxProviderNanoUsd:number};operationId:string};
type BindResult={state:'registered_accounting_only'}|{state:'refused_unknown_or_conflict'};
type ReadyResult={state:'recoverable_ready_no_debit'}|{state:'refused_unknown_or_conflict'};
function validBinding(i:FutureResultIdentity,requestId:string,programId:string):boolean{
 return isKey(i.quote.ownerId)&&isKey(requestId)&&validProgram(programId)&&HASH.test(i.quote.requestDigest)
   &&typeof i.operationId==='string'&&i.operationId.length>0&&i.operationId.length<=128;
}
/** Caller must pass original #348 reservation in THIS transaction, not an
 * independently committed reservation. On registry conflict after reserve,
 * rollback both. An uncertain commit is never permission to retry/dispatch. */
export async function registerFutureResultDraft(sql:BillingSql,id:FutureResultIdentity,requestId:string,programId:string,parsed:unknown,
 reserve:(tx:CreditsSql)=>Promise<{state:string}>):Promise<BindResult>{
 if(!validBinding(id,requestId,programId)||!parsed||typeof parsed!=='object'||(parsed as Record<string,unknown>).program_id!==programId)return {state:'refused_unknown_or_conflict'};
 const q=id.quote;
 try{
  const bodyDigest=resultRequestDigest(q.endpoint,parsed);
  await sql.begin(async tx=>{
   // #348 sets transaction isolation before any statement.
   if((await reserve(tx)).state!=='recorded_accounting_only')throw Error('reserve unconfirmed');
   const rows=await tx.unsafe(`INSERT INTO revenue_evidence_private.future_result_requests
      (operation_id,quote_id,owner_id,lot_id,payment_id,version,mode,endpoint,context_digest,burn,cap,program_id,request_id,body_digest)
      SELECT b.operation_id,b.quote_id,b.owner_id,b.lot_id,b.payment_id,b.version,b.mode,b.endpoint,b.digest,b.burn,b.cap,$12,$13,$14
      FROM tier_quote_rehearsal.bindings b JOIN revenue_evidence_private.future_earned_bindings e USING(operation_id)
      WHERE b.operation_id=$1 AND b.quote_id=$2 AND b.owner_id=$3 AND b.lot_id=$4 AND b.payment_id=$5 AND b.version=$6
        AND b.mode=$7 AND b.endpoint=$8 AND b.digest=$9 AND b.burn=$10 AND b.cap=$11
        AND e.quote_id=b.quote_id AND e.owner_id=b.owner_id AND e.lot_id=b.lot_id AND e.payment_id=b.payment_id
        AND e.version=b.version AND e.burn=b.burn AND e.cap=b.cap RETURNING operation_id`,
    [id.operationId,q.id,q.ownerId,q.lotId,q.paymentId,q.policy,q.mode,q.endpoint,q.requestDigest,q.credits,q.maxProviderNanoUsd,programId,requestId,bodyDigest]);
   if(rows.length!==1)throw Error('request registration unconfirmed');
  });
  return {state:'registered_accounting_only'};
 }catch{return {state:'refused_unknown_or_conflict'};}
}
/** Prepare immutable exact recoverable bytes in the same transaction as
 * #354 ready/close. No automatic delivery or debit. Only trusted terminal
 * runner, not an arbitrary user request or one completed provider round. */
export async function prepareFutureResultDraft(sql:BillingSql,id:FutureResultIdentity,runId:string,result:TerminalResult,
 ready:(tx:CreditsSql,digest:string)=>Promise<string>):Promise<ReadyResult>{
 if(!isKey(runId)||!validTerminalResult(id.quote.endpoint,result))return {state:'refused_unknown_or_conflict'};
 const q=id.quote,digest=resultDigest(result.body);
 try{
  await sql.begin(async tx=>{
   // Consistent global→payment/account/op/lot order before writing result.
   const policy=await tx.unsafe('UPDATE public.provider_budget_policy SET revision=revision+1 WHERE singleton RETURNING revision');
   if(policy.length!==1)throw Error('unknown policy');
   if((await tx.unsafe('SELECT id FROM payments WHERE id=$1 FOR UPDATE',[q.paymentId])).length!==1)throw Error('unknown payment');
   if((await tx.unsafe('SELECT user_id FROM credit_accounts WHERE user_id=$1 FOR UPDATE',[q.ownerId])).length!==1)throw Error('unknown account');
   if((await tx.unsafe('SELECT operation_id FROM ai_operations WHERE operation_id=$1 FOR UPDATE',[id.operationId])).length!==1)throw Error('unknown operation');
   if((await tx.unsafe('SELECT id FROM credit_lots WHERE id=$1 FOR UPDATE',[q.lotId])).length!==1)throw Error('unknown lot');
   const inserted=await tx.unsafe(`INSERT INTO revenue_evidence_private.future_terminal_results(operation_id,result_digest,content_type,body)
     SELECT k.operation_id,$5,$6,$7 FROM revenue_evidence_private.future_result_requests k
     JOIN revenue_evidence_private.future_active_runs a USING(operation_id)
     WHERE k.operation_id=$1 AND k.quote_id=$2 AND k.owner_id=$3 AND a.run_id=$4 AND a.state='open'
       AND a.quote_id=k.quote_id AND a.owner_id=k.owner_id AND a.lot_id=k.lot_id AND a.payment_id=k.payment_id
       AND a.version=k.version AND a.mode=k.mode AND a.endpoint=k.endpoint AND a.digest=k.context_digest AND a.burn=k.burn AND a.cap=k.cap
     RETURNING operation_id`,[id.operationId,q.id,q.ownerId,runId,digest,result.contentType,result.body]);
   if(inserted.length!==1)throw Error('durable result unconfirmed');
   if(await ready(tx,digest)!=='ready_no_debit')throw Error('ready/close unconfirmed');
  });
  return {state:'recoverable_ready_no_debit'};
 }catch{return {state:'refused_unknown_or_conflict'};}
}
