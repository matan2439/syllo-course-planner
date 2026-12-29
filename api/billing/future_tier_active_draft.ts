/** REVIEW ONLY, no mounted route. This terminal-delivery candidate intentionally
 * buffers answer text until all claimed sends settle and run closes. Actual
 * live v2 first-text behavior unchanged, future #346 remains refused. */
import type {CreditsSql} from '../ai/credits';
import type {DraftQuote,ServerSelection} from './tier_quote_draft';
export type ActiveIdentity={quote:DraftQuote;selection:ServerSelection;operationId:string;runId:string};
export type ActiveAction='open'|'ready'|'deliver'|'abort';
export type ActiveOutcome='opened_accounting_only'|'ready_no_debit'|'delivered'|'already_delivered'|'released'|'reconcile'|'denied'|'unknown_ack';
/** Only for synthetic trusted server-owned lifecycle and verified mock result
 * receipt. Never accept a raw client's delivery acknowledgement or digest. */
export async function advanceFutureActiveDraft(sql:CreditsSql,id:ActiveIdentity,action:ActiveAction,resultDigest?:string):Promise<ActiveOutcome>{
 const q=id.quote,s=id.selection;
 if(q.ownerId!==s.verifiedOwnerId||q.mode!==s.requestedMode||q.endpoint!==s.endpoint||q.requestDigest!==s.requestDigest
   ||((action==='ready'||action==='deliver')&&(!resultDigest||! /^[a-f0-9]{64}$/.test(resultDigest))))return 'denied';
 try{
  const rows=await sql.unsafe(`SELECT revenue_evidence_private.advance_future_active_run(
    $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) AS status`,
    [q.ownerId,id.operationId,q.id,id.runId,q.lotId,q.paymentId,q.policy,q.mode,q.endpoint,q.requestDigest,q.credits,q.maxProviderNanoUsd,action,resultDigest??null]);
  const status=rows.length===1?rows[0].status:null;
  switch(status){
   case 'opened_accounting_only':case 'ready_no_debit':case 'delivered':case 'already_delivered':
   case 'released':case 'reconcile':case 'denied':return status;
   default:return 'unknown_ack';
  }
 }catch{return 'unknown_ack';}
}
