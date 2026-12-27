/** Draft-only, default-off account acceptance and immutable archive routes. */
import type { VercelRequest,VercelResponse } from '@vercel/node';
import { verifiedUserId } from './ai/auth_session';
import { billingSql } from './ai/metering';
import type { BillingSql } from './ai/credits';
import { activeSiteTermsService,readSiteTermsArchive,siteTermsRolloutConfig,siteTermsRolloutEnabled } from './legal/site_terms_rollout';

interface Deps {
  env?:NodeJS.ProcessEnv;
  sql?:()=>BillingSql|null;
  verifyUser?:(req:VercelRequest,res:VercelResponse)=>Promise<string|null>;
}
const fail=(res:VercelResponse,status:number,code:string)=>res.status(status).json({ok:false,code});
export function createSiteTermsHandler(deps:Deps={}) {
  return async function handler(req:VercelRequest,res:VercelResponse) {
    res.setHeader('Cache-Control','private, no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    const env=deps.env??process.env;
    const archive=req.query?.archive;
    if(!siteTermsRolloutEnabled(env)){
      if(req.method==='GET' && archive===undefined)return res.status(200).json({rollout:'off'});
      return fail(res,404,'NOT_AVAILABLE');
    }
    try {
      const config=siteTermsRolloutConfig(env);
      if(archive!==undefined){
        if(req.method!=='GET' || typeof archive!=='string')return fail(res,404,'NOT_AVAILABLE');
        const sql=(deps.sql??billingSql)();
        if(!sql)return fail(res,503,'NOT_AVAILABLE');
        const bytes=await readSiteTermsArchive(sql,archive);
        if(!bytes)return fail(res,404,'NOT_AVAILABLE');
        res.setHeader('Content-Type','text/plain; charset=utf-8');
        res.setHeader('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'; sandbox");
        res.setHeader('Content-Length',String(bytes.length));
        return res.status(200).end(bytes);
      }
      if(req.method!=='GET' && req.method!=='POST')return fail(res,405,'INVALID_REQUEST');
      // Fixed origin; no trust in forwarded Host and no cross-site mutation.
      const origin=req.headers.origin;
      const fetchSite=req.headers['sec-fetch-site'];
      if((origin!==undefined && origin!==config.origin) ||
          (fetchSite!==undefined && fetchSite!=='same-origin' && fetchSite!=='none') ||
          (req.method==='POST' && origin!==config.origin))return fail(res,403,'INVALID_REQUEST');
      if(req.method==='POST' && !/^application\/json(?:\s*;|$)/i.test(String(req.headers['content-type']??'')))return fail(res,415,'INVALID_REQUEST');
      const userId=await (deps.verifyUser??verifiedUserId)(req,res);
      if(!userId)return fail(res,401,'SIGN_IN_REQUIRED');
      const sql=(deps.sql??billingSql)();
      if(!sql)return fail(res,503,'NOT_AVAILABLE');
      const service=await activeSiteTermsService(sql,config);
      const owner={kind:'account' as const,id:userId};
      if(req.method==='GET')return res.status(200).json({rollout:'on',status:await service.status(owner)});
      const result=await service.accept(owner,req.body);
      return res.status(result.ok?200:result.code==='INVALID_REQUEST'?400:409).json(result);
    } catch {return fail(res,503,'NOT_AVAILABLE');}
  };
}
export default createSiteTermsHandler();
