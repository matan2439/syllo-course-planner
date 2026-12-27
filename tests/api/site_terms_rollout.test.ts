import { createHash,randomUUID } from 'node:crypto';
import { ALL_BILLING,createBillingDb,migration,type BillingDb } from './helpers/billing_db';
import { createSiteTermsHandler } from '../../api/site-terms';
import { siteTermsAdmission } from '../../api/legal/site_terms_rollout';
import { releaseFingerprint } from '../../api/legal/site_terms_receipts';
import { acceptanceRequest,TERMS_PRESENTATION_VERSION,type PublishedSiteTerms } from '../../shared/legal/site_terms';
import { applyCreditTransaction } from '../../api/ai/credits';
import { openMeteredOperation } from '../../api/ai/metering';
import { createBillingHandler } from '../../api/billing';

let db:BillingDb;
beforeAll(async()=>{
  db=await createBillingDb(ALL_BILLING);
  await db.pg.exec('CREATE ROLE service_role NOLOGIN BYPASSRLS');
  for(const file of ['legal/001_site_terms_receipts_draft.sql','legal/002_site_terms_archives_draft.sql']){
    await db.pg.exec(migration(file));await db.pg.exec(migration(file));
  }
},60_000);
afterAll(()=>db?.pg.close());
const origin='https://synthetic.example';
const hash=(text:string)=>createHash('sha256').update(text).digest('hex');
const bytes=(version:string)=>'Synthetic fixture only: '+version+'\nבדיקה\n';
const release=(id=1):PublishedSiteTerms=>{
  const terms='synthetic-terms-'+id,notice='synthetic-notice-'+id;
  return {state:'published',releaseId:'synthetic-release-'+id,presentationVersion:TERMS_PRESENTATION_VERSION,
    terms:{version:terms,sha256:hash(bytes(terms)),href:'/legal/archive/'+terms},
    privacyNotice:{version:notice,sha256:hash(bytes(notice)),href:'/legal/archive/'+notice}};
};
const envFor=(r:PublishedSiteTerms):NodeJS.ProcessEnv=>({SITE_TERMS_ROLLOUT:'enabled',SITE_TERMS_APPROVED_FINGERPRINT:releaseFingerprint(r),
  SITE_TERMS_RECEIPT_SECRET_HEX:'a1'.repeat(32),SITE_TERMS_ORIGIN:origin});
async function register(r:PublishedSiteTerms,archive:'valid'|'missing'|'wrong'='valid'){
  for(const d of [r.terms,r.privacyNotice]){
    await db.pg.query('INSERT INTO site_terms_private.documents(version,sha256) VALUES($1,$2)',[d.version,d.sha256]);
    if(archive!=='missing')await db.pg.query('INSERT INTO site_terms_private.document_archives(version,content) VALUES($1,$2)',
      [d.version,archive==='wrong'?'wrong bytes':bytes(d.version)]);
  }
  await db.pg.query('INSERT INTO site_terms_private.approved_releases(fingerprint,release_id,terms_version,privacy_version,presentation_version) VALUES($1,$2,$3,$4,$5)',
    [releaseFingerprint(r),r.releaseId,r.terms.version,r.privacyNotice.version,r.presentationVersion]);
  await db.pg.query('INSERT INTO site_terms_private.active_release(singleton,fingerprint) VALUES(true,$1) ON CONFLICT(singleton) DO UPDATE SET fingerprint=excluded.fingerprint',[releaseFingerprint(r)]);
}
function response(){
  const res:any={statusCode:200,body:null as unknown,headers:{},status(n:number){this.statusCode=n;return this;},
    json(v:unknown){this.body=v;return this;},end(v:unknown){this.body=v;return this;},
    setHeader(k:string,v:unknown){this.headers[k]=v;},getHeader(k:string){return this.headers[k];}};
  return res;
}
async function call(handler:ReturnType<typeof createSiteTermsHandler>,method:string,body?:unknown,query={},headers:Record<string,unknown>={origin,'content-type':'application/json','sec-fetch-site':'same-origin'}){
  const res=response();
  await handler({method,headers,body,query} as any,res);
  return res;
}
const count=async()=>Number((await db.one('SELECT count(*)::int AS n FROM site_terms_private.receipts')).n);

test('rollout OFF: GET status no DB/auth IO, no assent or archive, server admission off',async()=>{
  const sql=jest.fn(),verifyUser=jest.fn();
  const handler=createSiteTermsHandler({env:{},sql,verifyUser});
  expect((await call(handler,'GET')).body).toEqual({rollout:'off'});
  expect((await call(handler,'POST',{agreed:true})).statusCode).toBe(404);
  expect((await call(handler,'GET',undefined,{archive:'anything'})).statusCode).toBe(404);
  expect(sql).not.toHaveBeenCalled();expect(verifyUser).not.toHaveBeenCalled();
  expect(await siteTermsAdmission({unsafe:sql},randomUUID(),{})).toBe('off');
  expect(await count()).toBe(0);
});
test('missing registration or missing/wrong exact archive bytes fail closed, never issue an unchecked form',async()=>{
  const user=await db.newUser();
  const absent=release(100),missing=release(101),wrong=release(102);
  for(const [r,archive] of [[absent,null],[missing,'missing'],[wrong,'wrong']] as const){
    if(archive)await register(r,archive);
    const env=envFor(r),handler=createSiteTermsHandler({env,sql:()=>db.sql,verifyUser:async()=>user});
    expect((await call(handler,'GET')).statusCode).toBe(503);
    expect(await siteTermsAdmission(db.sql,user,env)).toBe('unavailable');
    expect((await call(handler,'POST',{agreed:true})).statusCode).toBe(503);
  }
  expect(await count()).toBe(0);
});
test('signed owner only, separate archive links exact bytes, no GET/decline/cross-origin receipt; explicit assent replay stable',async()=>{
  const r=release(1);await register(r);
  const env=envFor(r),user=await db.newUser(),other=await db.newUser();
  let owner:string|null=null;
  const handler=createSiteTermsHandler({env,sql:()=>db.sql,verifyUser:async()=>owner});
  expect((await call(handler,'GET')).statusCode).toBe(401);
  expect((await call(handler,'POST',{})).statusCode).toBe(401);
  // Public archive gets no account ID or receipt, exactly hashed bytes.
  const doc=await call(handler,'GET',undefined,{archive:r.terms.version});
  expect(doc.statusCode).toBe(200);expect(doc.headers['Content-Type']).toBe('text/plain; charset=utf-8');
  expect(hash(doc.body.toString('utf8'))).toBe(r.terms.sha256);
  expect(await count()).toBe(0);
  owner=user;
  const status=(await call(handler,'GET')).body.status;
  expect(status.state).toBe('required');
  expect(await siteTermsAdmission(db.sql,user,env)).toBe('required');
  const req=acceptanceRequest(status);
  expect((await call(handler,'POST',{...req,agreed:false})).statusCode).toBe(400);
  expect((await call(handler,'POST',{...req,userId:user})).statusCode).toBe(400);
  expect((await call(handler,'POST',req,{}, {origin:'https://evil.example','content-type':'application/json'})).statusCode).toBe(403);
  expect((await call(handler,'POST',req,{}, {'content-type':'application/json'})).statusCode).toBe(403);
  owner=other;
  expect((await call(handler,'POST',req)).body.code).toBe('CHALLENGE_INVALID');
  expect(await count()).toBe(0);
  owner=user;
  const accepted=await call(handler,'POST',req);
  expect(accepted.body.ok).toBe(true);
  expect((await call(handler,'POST',req)).body).toEqual(accepted.body);
  expect((await call(handler,'GET')).body.status).toEqual(accepted.body.status);
  expect(await siteTermsAdmission(db.sql,user,env)).toBe('accepted');
  expect(await siteTermsAdmission(db.sql,other,env)).toBe('required');
  expect(await count()).toBe(1);
  const r2=release(2);await register(r2);
  expect(await siteTermsAdmission(db.sql,user,env)).toBe('unavailable'); // stale approved fingerprint
  const updated=createSiteTermsHandler({env:envFor(r2),sql:()=>db.sql,verifyUser:async()=>user});
  expect((await call(updated,'POST',req)).body.code).toBe('RELEASE_CHANGED');
  expect((await call(updated,'GET')).body.status.state).toBe('required');
  expect(await count()).toBe(1);
});
test('actual paid AI meter and checkout fail before provider or purchase when legal state missing; accepted account may reserve; refund/history not gated',async()=>{
  const r=release(3);await register(r);
  const env=envFor(r),user=await db.newUser();
  await applyCreditTransaction(db.sql,{userId:user,delta:2,kind:'purchase',reference:'synthetic:'+randomUUID()});
  const oldEnv=process.env;process.env={...oldEnv,...env};
  try{
    const meter=()=>openMeteredOperation({headers:{}},response(),{endpoint:'conversation',model:'gpt-6-sol'},
      {verifyUser:async()=>user,sql:()=>db.sql,deployed:()=>true});
    expect(await meter()).toEqual({refused:'terms_required'});
    expect(await db.rows('SELECT operation_id FROM ai_operations WHERE user_id=$1',[user])).toEqual([]);
    const api=jest.fn();
    const billing=createBillingHandler({env,config:()=>({environment:'sandbox',apiKey:'fixture',webhookSecret:'fixture',apiBase:'https://synthetic.example'}),api,
      verifyUser:async()=>user,sql:()=>db.sql});
    const checkout=response();
    await billing({method:'POST',headers:{'content-type':'application/json'},query:{route:'checkout'},body:{}} as any,checkout);
    expect(checkout.statusCode).toBe(428);expect(checkout.body.code).toBe('SITE_TERMS_REQUIRED');expect(api).not.toHaveBeenCalled();
    const history=response();
    await billing({method:'GET',headers:{},query:{route:'me'}} as any,history);
    expect(history.statusCode).toBe(200);
    const handler=createSiteTermsHandler({env,sql:()=>db.sql,verifyUser:async()=>user});
    const form=acceptanceRequest((await call(handler,'GET')).body.status);
    expect((await call(handler,'POST',form)).body.ok).toBe(true);
    const allowed=await meter();
    if('refused' in allowed)throw new Error('expected admitted meter');
    await allowed.release();
    const before=await count();
    expect(await siteTermsAdmission(db.sql,user,{...env,SITE_TERMS_APPROVED_FINGERPRINT:'f'.repeat(64)})).toBe('unavailable');
    expect(await count()).toBe(before);
  }finally{process.env=oldEnv;}
});
