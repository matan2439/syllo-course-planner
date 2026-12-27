/** Draft rollout composition. No release is registered or activated by code. */
import { createHash } from 'node:crypto';
import { publishedSiteTermsSchema, type PublishedSiteTerms } from '../../shared/legal/site_terms';
import type { BillingSql, CreditsSql } from '../ai/credits';
import { PostgresSiteTermsReceiptStore } from './postgres_site_terms_receipts';
import { createSiteTermsReceiptService, releaseFingerprint } from './site_terms_receipts';

const HASH=/^[0-9a-f]{64}$/;
const VERSION=/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/;
const unavailable=()=>new Error('Site terms unavailable');
export const siteTermsRolloutEnabled=(env:NodeJS.ProcessEnv=process.env)=>env.SITE_TERMS_ROLLOUT==='enabled';

export interface SiteTermsRolloutConfig { fingerprint:string; origin:string; secret:Buffer }
export function siteTermsRolloutConfig(env:NodeJS.ProcessEnv=process.env):SiteTermsRolloutConfig {
  if(!siteTermsRolloutEnabled(env))throw unavailable();
  const fingerprint=env.SITE_TERMS_APPROVED_FINGERPRINT??'';
  const secret=env.SITE_TERMS_RECEIPT_SECRET_HEX??'';
  const origin=env.SITE_TERMS_ORIGIN??'';
  let url:URL;
  try {url=new URL(origin);} catch {throw unavailable();}
  if(!HASH.test(fingerprint) || !/^[0-9a-f]{64}$/.test(secret) || url.protocol!=='https:' || url.origin!==origin)throw unavailable();
  return {fingerprint,origin,secret:Buffer.from(secret,'hex')};
}

async function loadActiveRelease(sql:CreditsSql,fingerprint:string):Promise<PublishedSiteTerms> {
  const rows=await sql.unsafe(`
    SELECT r.fingerprint,r.release_id,r.presentation_version,
           t.version AS terms_version,t.sha256 AS terms_sha256,
           p.version AS privacy_version,p.sha256 AS privacy_sha256
      FROM site_terms_private.active_release a
      JOIN site_terms_private.approved_releases r ON r.fingerprint=a.fingerprint
      JOIN site_terms_private.documents t ON t.version=r.terms_version
      JOIN site_terms_private.documents p ON p.version=r.privacy_version
      JOIN site_terms_private.document_archives ta ON ta.version=t.version
      JOIN site_terms_private.document_archives pa ON pa.version=p.version
     WHERE r.fingerprint=$1 AND r.approved_at<=statement_timestamp()
       AND encode(sha256(convert_to(ta.content,'UTF8')),'hex')=t.sha256
       AND encode(sha256(convert_to(pa.content,'UTF8')),'hex')=p.sha256
  `,[fingerprint]);
  if(rows.length!==1)throw unavailable();
  const row=rows[0];
  const release=publishedSiteTermsSchema.safeParse({
    state:'published',releaseId:row.release_id,presentationVersion:row.presentation_version,
    terms:{version:row.terms_version,sha256:row.terms_sha256,href:'/legal/archive/'+String(row.terms_version)},
    privacyNotice:{version:row.privacy_version,sha256:row.privacy_sha256,href:'/legal/archive/'+String(row.privacy_version)},
  });
  if(!release.success || row.fingerprint!==fingerprint || releaseFingerprint(release.data)!==fingerprint)throw unavailable();
  return release.data;
}

export async function activeSiteTermsService(sql:BillingSql,config:SiteTermsRolloutConfig) {
  const release=await loadActiveRelease(sql,config.fingerprint);
  return createSiteTermsReceiptService({
    store:new PostgresSiteTermsReceiptStore(sql),secret:config.secret,getApprovedRelease:()=>release,
  });
}

/** Read-only admission check. With rollout off, do not query or collect anything. */
export async function siteTermsAdmission(sql:CreditsSql,userId:string,env:NodeJS.ProcessEnv=process.env):
  Promise<'off'|'accepted'|'required'|'unavailable'> {
  if(!siteTermsRolloutEnabled(env))return 'off';
  try {
    if(typeof (sql as BillingSql).begin!=='function')return 'unavailable';
    const service=await activeSiteTermsService(sql as BillingSql,siteTermsRolloutConfig(env));
    const status=await service.status({kind:'account',id:userId});
    return status.state==='accepted'?'accepted':status.state==='required'?'required':'unavailable';
  } catch {return 'unavailable';}
}

/** Public, version-pinned approved document bytes only; no guest receipt. */
export async function readSiteTermsArchive(sql:CreditsSql,version:string):Promise<Buffer|null> {
  if(!VERSION.test(version) || /draft/i.test(version))return null;
  const rows=await sql.unsafe(`
    SELECT d.sha256,a.content FROM site_terms_private.documents d
      JOIN site_terms_private.document_archives a USING(version)
     WHERE d.version=$1 AND EXISTS (
       SELECT 1 FROM site_terms_private.approved_releases r
       WHERE (r.terms_version=d.version OR r.privacy_version=d.version)
         AND r.approved_at<=statement_timestamp()
     )
  `,[version]);
  if(!rows.length)return null;
  if(rows.length!==1 || typeof rows[0].content!=='string' || typeof rows[0].sha256!=='string')throw unavailable();
  const bytes=Buffer.from(rows[0].content,'utf8');
  if(!bytes.length || bytes.length>524288 || createHash('sha256').update(bytes).digest('hex')!==rows[0].sha256)throw unavailable();
  return bytes;
}
