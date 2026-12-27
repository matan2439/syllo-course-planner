'use client'

import { useEffect, useState } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { openAccount, openBuyCredits, resumeBuyCredits } from './ai_access'
import { paddleClientConfigured } from './paddle-client'

// Owner-approved base prices for information only. The actual localized,
// tax-aware price is obtained from Paddle in the purchase dialog.
const LAUNCH_OFFERS = [
  { id:'credits_small', name:'תכנון ממוקד', uses:10, price:'6.99' },
  { id:'credits_medium', name:'תכנון והעמקה', uses:15, price:'9.99' },
  { id:'credits_large', name:'תכנון רחב', uses:20, price:'12.99' },
] as const
type OfferId = typeof LAUNCH_OFFERS[number]['id']
type Sales = { state:'checking'|'closed'|'error'|'open'; available:OfferId[] }
const BUTTON = 'inline-flex min-h-11 items-center justify-center rounded-full bg-[var(--purple-strong)] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[var(--purple)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--purple)] disabled:opacity-60'

/** The public package API is the authority: credentials alone never mean sales are open. */
export default function PricingPurchasePanel() {
  const auth = useAuth()
  const [sales,setSales] = useState<Sales>({state:'checking',available:[]})
  const [check,setCheck] = useState(0)
  const [link,setLink] = useState<string|null>(null)
  useEffect(()=>{
    const params = new URL(window.location.href).searchParams
    if (params.has('_ptxn')) setLink(params.getAll('_ptxn').length===1 ? params.get('_ptxn')! : '')
  },[])
  const validLink = link !== null && /^txn_[0-9a-z]{26}$/.test(link)
  const discardLink = () => {
    const url = new URL(window.location.href)
    url.searchParams.delete('_ptxn')
    window.history.replaceState(window.history.state,'',url)
    setLink(null)
  }
  useEffect(() => {
    let live = true
    const controller = new AbortController()
    if (!paddleClientConfigured()) {
      setSales({state:'closed',available:[]})
      return
    }
    setSales({state:'checking',available:[]})
    void (async()=>{
      try {
        const res = await fetch('/api/billing/packages',{credentials:'same-origin',cache:'no-store',signal:controller.signal})
        const body = await res.json()
        if (!live) return
        if (!res.ok || body?.ok !== true || !Array.isArray(body.packages)) { setSales({state:'error',available:[]}); return }
        // Product landing advertises the production catalog; sandbox packages
        // intentionally differ in entitlement and must not be shown as Live.
        if (body.environment !== 'production' || !body.packages.length) { setSales({state:'closed',available:[]}); return }
        const available = LAUNCH_OFFERS.filter(offer=>body.packages.some((p:any)=>p?.id===offer.id && p.credits===offer.uses && typeof p.paddle_price_id==='string' && p.paddle_price_id.startsWith('pri_'))).map(o=>o.id)
        setSales(available.length ? {state:'open',available} : {state:'error',available:[]})
      } catch {
        if(live) setSales({state:'error',available:[]})
      }
    })()
    return ()=>{live=false; controller.abort()}
  },[check])
  const canBuy = sales.state==='open'
  const developer = auth.profile?.billing_exempt
  return (
    <>
      <aside aria-label="סטטוס המחירים" className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 text-sm leading-relaxed">
        <h2 className="font-bold">{canBuy?'בחרו חבילת שימוש':'חבילות לשימוש בעוזר הלימודים'}</h2>
        <p className="mt-2 text-[var(--text-muted)]" role="status">
          {sales.state==='checking'?'בודקים אם הרכישה זמינה…':sales.state==='closed'?'הרכישה עדיין אינה זמינה.':sales.state==='error'?'לא הצלחנו לבדוק אם הרכישה זמינה כרגע.':'ניתן לרכוש חבילה חד־פעמית. המחיר הסופי, המטבע והמיסים יוצגו לפני אישור הרכישה.'}
        </p>
        {sales.state==='error' && <button type="button" onClick={()=>setCheck(n=>n+1)} className="mt-2 underline text-[var(--purple)]">בדיקה מחדש</button>}
        {link !== null && <div className="mt-4 space-y-2 border-t border-[var(--border)] pt-3">
          <p className="text-sm" role="status">{validLink?'הגעתם מקישור לרכישה קיימת. נוודא שהיא שייכת לחשבון שלכם לפני שנפתח אותה.':'קישור הרכישה אינו תקין.'}</p>
          {canBuy && validLink && !developer && <button type="button" className={BUTTON} disabled={auth.loading || !auth.enabled} onClick={()=>auth.user?resumeBuyCredits(link):openAccount()}>{auth.user?'המשך רכישה קיימת':'התחברו להמשך הרכישה'}</button>}
          <button type="button" className="block text-sm underline" onClick={discardLink}>חזרה לחבילות</button>
        </div>}
        {link === null && canBuy && !developer && <button type="button" className={BUTTON+' mt-4'} disabled={auth.loading || !auth.enabled}
          onClick={()=>auth.user?openBuyCredits():openAccount()}>{auth.user?'רכישת קרדיטים':'התחברו כדי לרכוש'}</button>}
        {canBuy && developer && <p className="mt-2 text-xs">חשבון הפיתוח שלכם פטור מרכישת קרדיטים.</p>}
      </aside>
      <section aria-labelledby="offers-heading">
        <h2 id="offers-heading" className="mb-4 text-base font-bold">בחרו כמה מקום להשאיר לשאלות</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          {LAUNCH_OFFERS.map(offer=>(
            <article key={offer.id} className="flex flex-col rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
              <h3 className="font-bold">{offer.name}</h3>
              <p className="mt-5 text-3xl font-bold tracking-tight text-[var(--purple)]"><bdi dir="ltr">${offer.price}</bdi></p>
              <p className="mt-1 text-xs text-[var(--text-muted)]">מחיר בסיס משוער חד־פעמי ב־USD</p>
              <p className="mt-6 text-lg font-semibold">{offer.uses} תשובות AI</p>
              <p className="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">סיוע בבניית תוכנית לימודים, השוואת קורסים ושינויים בתכנון לפי ההעדפות שלכם.</p>
              <p className="mt-6 border-t border-[var(--border)] pt-4 text-xs text-[var(--text-muted)]">{sales.available.includes(offer.id)?'זמין לרכישה':'לא זמין לרכישה כרגע'}</p>
            </article>
          ))}
        </div>
      </section>
    </>
  )
}
