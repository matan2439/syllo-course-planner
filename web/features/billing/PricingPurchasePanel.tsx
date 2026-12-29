'use client'

import { useEffect, useState } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { useLocale } from '../locale/LocaleProvider'
import { openAccount, openBuyCredits, resumeBuyCredits } from './ai_access'
import { paddleClientConfigured } from './paddle-client'

// Owner-approved base prices for information only. The actual localized,
// tax-aware price is obtained from Paddle in the purchase dialog.
const LAUNCH_OFFERS = [
  { id:'credits_small', name:'תכנון ממוקד', nameEn:'Focused planning', uses:10, price:'6.99', fit:'לבדיקת כמה קורסים או שאלה ממוקדת על התכנון.', fitEn:'Compare a few courses or explore a focused planning question.' },
  { id:'credits_medium', name:'תכנון והעמקה', nameEn:'Planning & review', uses:15, price:'9.99', fit:'להשוואת חלופות ולשאלות המשך על הסמסטר.', fitEn:'Explore alternatives and follow-up questions about a semester.' },
  { id:'credits_large', name:'תכנון רחב', nameEn:'Extended planning', uses:20, price:'12.99', fit:'ליותר שאלות, תיקונים ובחינת שינויים לאורך התכנון.', fitEn:'Leave more room for questions, revisions and planning changes.' },
] as const
type OfferId = typeof LAUNCH_OFFERS[number]['id']
type Sales = { state:'checking'|'closed'|'error'|'open'; available:OfferId[] }
const BUTTON = 'inline-flex min-h-11 items-center justify-center rounded-full bg-[var(--purple-strong)] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[var(--purple)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--purple)] disabled:opacity-60'

/** The public package API is the authority: credentials alone never mean sales are open. */
export default function PricingPurchasePanel() {
  const auth = useAuth()
  const { t } = useLocale()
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
      <aside aria-label={t('סטטוס המחירים', 'Purchase status')} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 text-sm leading-relaxed">
        <p className="font-medium" role="status">
          {sales.state==='checking'?t('בודקים אם הרכישה זמינה…','Checking availability…'):sales.state==='closed'?t('הרכישה עדיין אינה זמינה.','Purchases are not available yet.'):sales.state==='error'?t('לא הצלחנו לבדוק אם הרכישה זמינה כרגע.','Could not check purchase availability.') : t('חבילה חד־פעמית. המחיר הסופי, המטבע והמיסים יוצגו לפני תשלום.','One-time package. Final price, currency and taxes are shown before payment.')}
        </p>
        {sales.state==='error' && <button type="button" onClick={()=>setCheck(n=>n+1)} className="mt-2 min-h-11 underline text-[var(--purple)]">{t('בדיקה מחדש','Retry')}</button>}
        {link !== null && <div className="mt-3 space-y-2 border-t border-[var(--border)] pt-3">
          <p className="text-sm" role="status">{validLink?t('נבדוק שהרכישה הקיימת שייכת לחשבון שלכם.','We will verify that the existing purchase belongs to your account.'):t('קישור הרכישה אינו תקין.','Invalid purchase link.')}</p>
          {canBuy && validLink && !developer && <button type="button" className={BUTTON} disabled={auth.loading || !auth.enabled} onClick={()=>auth.user?resumeBuyCredits(link):openAccount()}>{auth.user?t('המשך רכישה קיימת','Resume purchase'):t('התחברו להמשך הרכישה','Sign in to resume')}</button>}
          <button type="button" className="block min-h-11 text-sm underline" onClick={discardLink}>{t('חזרה לחבילות','Back to packages')}</button>
        </div>}
        {link === null && canBuy && !developer && <button type="button" className={BUTTON+' mt-3'} disabled={auth.loading || !auth.enabled}
          onClick={()=>auth.user?openBuyCredits():openAccount()}>{auth.user?t('רכישת קרדיטים','Buy credits'):t('התחברו כדי לרכוש','Sign in to buy')}</button>}
        {canBuy && developer && <p className="mt-2 text-xs">{t('חשבון הפיתוח שלכם פטור מרכישת קרדיטים.','Your development account is exempt from purchasing credits.')}</p>}
      </aside>
      <section aria-labelledby="offers-heading">
        <div className="mb-3">
          <h2 id="offers-heading" className="text-base font-bold">{t('בחרו לפי כמות התשובות','Choose your response balance')}</h2>
          <p className="mt-1 text-sm text-[var(--text-muted)]">{t('אותו עוזר AI בכל החבילות. ההבדל הוא בכמות התשובות.','Same AI assistant in every package; only the response balance differs.')}</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          {LAUNCH_OFFERS.map(offer=>(
            <article key={offer.id} className="flex flex-col gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
              <h3 className="font-bold">{t(offer.name,offer.nameEn)}</h3>
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <p className="text-xl font-bold">{t(offer.uses+' תשובות AI',offer.uses+' AI responses')}</p>
                <p className="text-2xl font-bold tracking-tight text-[var(--purple)]"><bdi dir="ltr">${offer.price}</bdi></p>
              </div>
              <p className="text-sm leading-relaxed text-[var(--text-muted)]">{t(offer.fit,offer.fitEn)}</p>
              <p className="mt-auto text-xs text-[var(--text-muted)]">{t('כ־','About ')}<bdi dir="ltr">${(Number(offer.price)/offer.uses).toFixed(2)}</bdi>{t(' לתשובה במחיר הבסיס',' per response at base price')}</p>
              <p className="border-t border-[var(--border)] pt-2 text-xs text-[var(--text-muted)]">{sales.available.includes(offer.id)?t('זמין לרכישה','Available to purchase'):t('לא זמין לרכישה כרגע','Not available yet')}</p>
            </article>
          ))}
        </div>
        <p className="mt-3 text-xs text-[var(--text-muted)]">{t('מחירי בסיס משוערים חד־פעמיים ב־USD. הדוגמאות להמחשה בלבד ואינן מבטיחות תוצאה או מספר תוכניות.','Indicative one-time USD base prices. Examples illustrate possible uses, not guaranteed results or numbers of plans.')}</p>
      </section>
    </>
  )
}
