'use client'

import { useEffect,useState,type ReactNode } from 'react'
import { z } from 'zod'
import { useAuth } from '../auth/AuthProvider'
import { useLocale } from '../locale/LocaleProvider'
import TermsAcceptanceDialog from './TermsAcceptanceDialog'
import { siteTermsStatusSchema,siteTermsAcceptResultSchema,samePublishedRelease,type SiteTermsAcceptRequest } from '../../../shared/legal/site_terms'

const wireStatus=z.union([z.object({rollout:z.literal('off')}).strict(),z.object({rollout:z.literal('on'),status:siteTermsStatusSchema}).strict()])
type WireStatus=z.infer<typeof wireStatus>
export const SITE_TERMS_REFRESH_EVENT='syllo:site-terms-refresh'
const rolloutEnabled=()=>process.env.NEXT_PUBLIC_SITE_TERMS_ROLLOUT==='enabled'
export function refreshTermsOnRefusal(status:number) {
  if(rolloutEnabled() && status===428 && typeof window!=='undefined') window.dispatchEvent(new Event(SITE_TERMS_REFRESH_EVENT))
}

/** Default-off: no fetch, modal, or access change. Server still enforces admission. */
export default function SiteTermsGate({children,enabled=rolloutEnabled(),fetchImpl}:{
  children:ReactNode; enabled?:boolean; fetchImpl?:typeof fetch
}) {
  if(!enabled)return <>{children}</>
  return <AccountGate fetchImpl={fetchImpl??globalThis.fetch}>{children}</AccountGate>
}
function AccountGate({children,fetchImpl}:{children:ReactNode;fetchImpl:typeof fetch}) {
  const auth=useAuth()
  const {t}=useLocale()
  if(auth.loading)return <p role="status" className="p-3 text-sm">{t('טוען פרטי חשבון…','Loading account…')}</p>
  if(!auth.user)return <p role="status" className="p-3 text-sm">{t('יש להתחבר כדי להמשיך.','Sign in to continue.')}</p>
  // Account switch synchronously unmounts the previous challenge/state.
  return <OwnerGate key={auth.user.id} fetchImpl={fetchImpl}>{children}</OwnerGate>
}
function OwnerGate({children,fetchImpl}:{children:ReactNode;fetchImpl:typeof fetch}) {
  const {t}=useLocale()
  const [state,setState]=useState<WireStatus|null>(null)
  const [failed,setFailed]=useState(false)
  const [declined,setDeclined]=useState(false)
  const [refresh,setRefresh]=useState(0)
  function reload(){setDeclined(false);setState(null);setFailed(false);setRefresh(x=>x+1)}
  useEffect(()=>{
    // Focus revalidates a server receipt. Do not discard a checked form
    // merely because the student returned from reading an archive document.
    const focus=()=>setRefresh(x=>x+1)
    const refusal=()=>reload()
    window.addEventListener('focus',focus)
    window.addEventListener(SITE_TERMS_REFRESH_EVENT,refusal)
    return ()=>{
      window.removeEventListener('focus',focus)
      window.removeEventListener(SITE_TERMS_REFRESH_EVENT,refusal)
    }
  },[])
  useEffect(()=>{
    const abort=new AbortController()
    let active=true
    void (async()=>{
      try{
        const response=await fetchImpl('/api/legal/site-terms',{credentials:'same-origin',cache:'no-store',signal:abort.signal})
        if(!response.ok)throw new Error('status unavailable')
        const parsed=wireStatus.safeParse(await response.json())
        if(!parsed.success || (parsed.data.rollout==='on' && parsed.data.status.state==='not_available'))throw new Error('status unavailable')
        if(active){
          const next=parsed.data
          setState(old=>old?.rollout==='on' && old.status.state==='required' &&
            next.rollout==='on' && next.status.state==='required' && samePublishedRelease(old.status.release,next.status.release)
              ? old : next)
          setFailed(false)
        }
      }catch{
        if(active){setState(null);setFailed(true)}
      }
    })()
    return ()=>{active=false;abort.abort()}
  },[fetchImpl,refresh])
  async function accept(body:SiteTermsAcceptRequest) {
    const response=await fetchImpl('/api/legal/site-terms',{method:'POST',credentials:'same-origin',cache:'no-store',
      headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
    const parsed=siteTermsAcceptResultSchema.safeParse(await response.json())
    if(!parsed.success || (parsed.data.ok && !response.ok))throw new Error('acceptance unavailable')
    return parsed.data
  }
  if(state?.rollout==='off' || (state?.rollout==='on' && state.status.state==='accepted'))return <>{children}</>
  const status=state?.rollout==='on'?state.status:null
  return <div className="space-y-2 p-3 text-sm text-[var(--text)]">
    <p role="status">{failed?t('לא ניתן לאמת את האישור כרגע.','Acceptance cannot be verified right now.'):
      status?.state==='required'?t('נדרש אישור תנאי שימוש כדי להמשיך.','Terms acceptance is required to continue.'):
      t('בודק את מצב האישור…','Checking acceptance…')}</p>
    {(failed || declined) && <button type="button" onClick={reload} className="min-h-11 underline">
      {t('בדיקה מחדש','Check again')}
    </button>}
    {status?.state==='required' && !declined && <TermsAcceptanceDialog status={status} onAccept={accept}
      onAccepted={accepted=>{
        if(samePublishedRelease(accepted.release,status.release)){setState({rollout:'on',status:accepted});setRefresh(x=>x+1)}
      }}
      onDecline={()=>setDeclined(true)} onRefresh={reload}/>}
  </div>
}
