import { createBillingHandler } from '../../api/billing';
import { LEGAL_VERSIONS, IMMEDIATE_SERVICE_CONSENT_VERSION } from '../../shared/billing/legal_versions';
import type { PaddleConfig } from '../../api/billing/paddle';

const id='txn_01h2b0qpjc0xt8k5aw6nsdec4p';
const price='pri_01m4bf9ge86dj44by7a603nm50';
const env={VERCEL_ENV:'production',PADDLE_ENV:'production',BILLING_LAUNCH_ENABLED:'true',
  PADDLE_PRICE_CREDITS_SMALL:price,PADDLE_PRICE_CREDITS_MEDIUM:'pri_01m4bf9gy11s5cft1m7r28ahcf',
  PADDLE_PRICE_CREDITS_LARGE:'pri_01m4bf9hagtt179xqzrqcee1wq'};
const config: PaddleConfig = {environment:'production',apiKey:'fixture',webhookSecret:'fixture',apiBase:'http://paddle.invalid'};
const record = {id:'1',package_id:'credits_small',package_version:2,credits_purchased:10,paddle_price_id:price,
  checkout_state:'checkout_created',dispute_state:'none',lot_id:null,payment_risk_state:'normal',
  terms:{supplier_terms:LEGAL_VERSIONS.supplierTerms,privacy_policy:LEGAL_VERSIONS.privacyPolicy,
    refund_policy:LEGAL_VERSIONS.refundPolicy,purchase_disclosure:LEGAL_VERSIONS.purchaseDisclosure,
    immediate_service_consent:IMMEDIATE_SERVICE_CONSENT_VERSION,accepted_at:'2026-12-27T12:00:00Z'}};
const transaction={id,status:'ready',collection_mode:'automatic',discount_id:null,custom_data:{syllo_user_id:'owner',syllo_payment_id:'1'},
  items:[{price:{id:price},quantity:1}]};
const body={transaction_id:id,accepted:true,disclosure_version:LEGAL_VERSIONS.purchaseDisclosure};
function fixture({row=record as any,txn=transaction as any,legal=true,user='owner' as string|null}={}) {
 const sql=jest.fn(async()=>row?[row]:[]);
 const getTransaction=jest.fn(async()=>txn),createTransaction=jest.fn();
 const handler=createBillingHandler({env,config:()=>config,legalReady:()=>legal,verifyUser:async()=>user,
  sql:()=>({unsafe:sql}) as any,api:()=>({getTransaction,createTransaction}) as any});
 async function call(method='GET',payload:Record<string,unknown>=body) {
   const res:any={statusCode:200,body:undefined,headersSent:false};
   res.status=(n:number)=>{res.statusCode=n;return res};res.json=(v:any)=>{res.body=v;res.headersSent=true;return res};
   res.setHeader=jest.fn();
   await handler({method,url:'/api/billing/resume',query:{route:'resume',transaction_id:payload.transaction_id},
      headers:{'content-type':'application/json'},body:payload} as any,res);
   return res;
 }
 return {call,sql,getTransaction,createTransaction};
}
test('owned current checkout reveals only package and resumes the exact provider transaction, never creates a new one',async()=>{
 const f=fixture();const check=await f.call();
 expect(check.body).toEqual({ok:true,package:{id:'credits_small',name_he:'חבילה קטנה',credits:10,paddle_price_id:price}});
 expect(f.sql).toHaveBeenCalledWith(expect.stringContaining('p.user_id = $1 AND p.paddle_transaction_id = $2 AND p.environment = $3'),['owner',id,'production']);
 expect(f.getTransaction).not.toHaveBeenCalled();
 expect((await f.call('POST')).body).toEqual({ok:true,transaction_id:id});
 expect(f.getTransaction).toHaveBeenCalledWith(id);expect(f.createTransaction).not.toHaveBeenCalled();
});
test.each([['foreign',null],['completed',{...record,checkout_state:'completed'}],['stale terms',{...record,terms:{...record.terms,privacy_policy:'old'}}],
 ['wrong price',{...record,paddle_price_id:'wrong'}],['disputed',{...record,dispute_state:'warning'}],['revoked account',{...record,payment_risk_state:'payment_risk_restricted'}]])(
 '%s checkout is not resumed',async(_,row)=>{const f=fixture({row});expect((await f.call('POST')).statusCode).toBeGreaterThanOrEqual(400);expect(f.getTransaction).not.toHaveBeenCalled()});
test.each([['wrong id',{...transaction,id:'other'}],['already paid',{...transaction,status:'completed'}],['discount',{...transaction,discount_id:'dsc_1'}],
 ['wrong owner',{...transaction,custom_data:{syllo_user_id:'other',syllo_payment_id:'1'}}],
 ['wrong quantity',{...transaction,items:[{price:{id:price},quantity:2}]}]])('reject %s provider state',async(_,txn)=>{
 const f=fixture({txn});expect((await f.call('POST')).statusCode).toBe(409);expect(f.createTransaction).not.toHaveBeenCalled();
});
test('guest, legal launch pending, malformed URL, unchecked consent all stop before any provider call',async()=>{
 const guest=fixture({user:null});expect((await guest.call()).statusCode).toBe(401);expect(guest.sql).not.toHaveBeenCalled();
 const closed=fixture({legal:false});expect((await closed.call('POST')).statusCode).toBe(503);expect(closed.sql).not.toHaveBeenCalled();
 const f=fixture();expect((await f.call('GET',{transaction_id:'txn_bad'})).statusCode).toBe(404);
 expect((await f.call('POST',{...body,accepted:false})).statusCode).toBe(400);expect(f.sql).not.toHaveBeenCalled();expect(f.getTransaction).not.toHaveBeenCalled();
});
