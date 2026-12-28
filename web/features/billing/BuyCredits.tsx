'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { BUY_CREDITS_EVENT, BUY_CREDITS_UNAVAILABLE_HE, RESUME_CREDITS_EVENT } from './ai_access'
import SiteTermsGate, { refreshTermsOnRefusal } from '../legal/SiteTermsGate'
import { IMMEDIATE_SERVICE_CONSENT_HE, IMMEDIATE_SERVICE_CONSENT_VERSION, LEGAL_VERSIONS, PURCHASE_DISCLOSURE_HE } from '../../../shared/billing/legal_versions'
import { loadPaddle, paddleClientConfigured, type PaddleEventData } from './paddle-client'

interface Pkg { id: string; name_he: string; credits: number; paddle_price_id: string }
interface Purchase {
  payment_id: string
  status: string
  completed_at: string | null
  credits: { purchased: number; consumed: number; in_use: number; unused: number; revoked: number }
  refund_request: { case_status: string; requested_at: string } | null
}

type Phase =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'choose' }
  | { kind: 'creating' }
  | { kind: 'checkout'; transactionId: string }
  | { kind: 'processing'; transactionId: string }
  | { kind: 'success'; credits: number }
  | { kind: 'error'; message: string }

const BTN = 'w-full rounded-lg bg-[var(--purple-strong)] px-3 py-2 text-sm font-semibold text-white hover:bg-[var(--purple)] disabled:opacity-60'
const PKG = 'flex w-full items-center justify-between gap-3 rounded-xl bg-[var(--purple-strong)] px-4 py-3 text-start text-white transition hover:bg-[var(--purple)] disabled:opacity-50'
const LINK = 'w-full text-xs font-semibold text-[var(--purple)] underline disabled:opacity-60'
const POLL_MS = 2_000
const POLL_LIMIT = 45 // ~90s; after that the purchase is still processed server-side

const STATUS_HE: Record<string, string> = {
  completed: 'הושלמה', partially_refunded: 'הוחזרה חלקית', refunded: 'הוחזרה', disputed: 'במחלוקת', chargeback: 'במחלוקת',
}

const REFUND_CASE_HE: Record<string, string> = {
  open: 'בקשת החזר התקבלה', in_progress: 'בקשת החזר בטיפול', awaiting_customer: 'בקשת החזר ממתינה לתשובתך', resolved: 'בקשת החזר טופלה',
}
const REFUND_REASON_MAX = 2000

async function getJson(url: string, init?: RequestInit) {
  const res = await fetch(url, { credentials: 'same-origin', ...init })
  const body = await res.json().catch(() => ({}))
  return { ok: res.ok, body, status: res.status }
}

/**
 * Buy Syllo Credits. The balance changes ONLY after the server processed Paddle's
 * verified webhook — never optimistically from the browser's checkout event.
 */
export default function BuyCredits({ onBalanceChanged, trigger = true }: {
  onBalanceChanged(): void
  /** Render the inline "buy credits" link; false = open only via openBuyCredits(). */
  trigger?: boolean
}) {
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const [packages, setPackages] = useState<Pkg[]>([])
  // Paddle's own localized price and product name per price id (never hardcoded here).
  const [preview, setPreview] = useState<Record<string, { total: string; name?: string }>>({})
  const [purchases, setPurchases] = useState<Purchase[]>([])
  const [accepted, setAccepted] = useState(false)
  const [immediateConsent, setImmediateConsent] = useState(false)
  const [quoteError, setQuoteError] = useState(false)
  const session = useRef(0)
  const buying = useRef(false)
  const activeTransaction = useRef<string | null>(null)
  const polls = useRef(0)
  const resumeId = useRef<string|null>(null)
  useEffect(() => () => { ++session.current; activeTransaction.current = null; buying.current = false }, [])

  useEffect(() => {
    if (phase.kind !== 'processing') return
    let current = true
    const timer = setInterval(async () => {
      polls.current += 1
      const { ok, body } = await getJson(`/api/billing/status?transaction_id=${encodeURIComponent(phase.transactionId)}`).catch(() => ({ ok: false, body: {} }))
      if (!current) return
      if (ok && body.credited) {
        clearInterval(timer)
        onBalanceChanged()
        setPhase({ kind: 'success', credits: Number(body.credits) })
      } else if (polls.current >= POLL_LIMIT) {
        clearInterval(timer)
        setPhase({ kind: 'error', message: 'התשלום עדיין בעיבוד. הקרדיטים יתווספו אוטומטית ברגע שהתשלום יאושר.' })
      }
    }, POLL_MS)
    return () => {current=false;clearInterval(timer)}
  }, [phase, onBalanceChanged])

  useEffect(() => {
    const onOpen = () => { if (paddleClientConfigured()) void open() }
    const onResume = (event: Event) => { const id = (event as CustomEvent).detail; if (paddleClientConfigured() && typeof id === 'string' && /^txn_[0-9a-z]{26}$/.test(id)) void open(id) }
    window.addEventListener(BUY_CREDITS_EVENT, onOpen)
    window.addEventListener(RESUME_CREDITS_EVENT, onResume)
    return () => {window.removeEventListener(BUY_CREDITS_EVENT, onOpen);window.removeEventListener(RESUME_CREDITS_EVENT, onResume)}
  })

  if (!paddleClientConfigured()) {
    // No checkout configured: say so instead of a dead button (or nothing at all).
    return trigger
      ? <button type="button" disabled className={`${LINK} cursor-not-allowed`}>{BUY_CREDITS_UNAVAILABLE_HE}</button>
      : null
  }

  const onPaddleEvent = (event: PaddleEventData) => {
    if (event.name === 'checkout.completed' && event.data?.transaction_id && event.data.transaction_id === activeTransaction.current) {
      polls.current = 0
      setPhase({ kind: 'processing', transactionId: event.data.transaction_id })
    }
  }

  const open = async (existing: string|null = null) => {
    const epoch = ++session.current
    buying.current = false
    activeTransaction.current = null
    resumeId.current = existing
    // Every checkout starts with an unselected consent and a newly obtained quote.
    setAccepted(false)
    setImmediateConsent(false)
    setQuoteError(false)
    setPreview({})
    setPackages([])
    setPurchases([])
    setPhase({ kind: 'loading' })
    try {
      if (!existing && new URL(window.location.href).searchParams.has('_ptxn')) {
        setPhase({kind:'error',message:'פתחו את הרכישה הקיימת מעמוד המחירים, או חזרו לחבילות.'});return
      }
      const [{ ok: packagesOk, body: pkgs }, { ok: accountOk, body: me }] = await Promise.all([getJson(existing ? '/api/billing/resume?transaction_id='+encodeURIComponent(existing) : '/api/billing/packages'), getJson('/api/billing/me')])
      if (epoch !== session.current) return
      const list: Pkg[] = packagesOk && pkgs.ok === true
        ? existing ? (pkgs.package && typeof pkgs.package.id === 'string' ? [pkgs.package] : []) : Array.isArray(pkgs.packages) ? pkgs.packages : [] : []
      if (existing && accountOk && me.ok === true && list.length) {
        const url = new URL(window.location.href)
        // Only remove the link we just verified; never replace a changed link.
        if (url.searchParams.has('_ptxn')) {
          if (url.searchParams.getAll('_ptxn').length!==1 || url.searchParams.get('_ptxn')!==existing) {
            setPhase({kind:'error',message:'קישור הרכישה השתנה. נסו שוב.'});return
          }
          url.searchParams.delete('_ptxn')
          window.history.replaceState(window.history.state,'',url)
        }
      }
      setPackages(accountOk && me.ok === true ? list : [])
      setPurchases(accountOk && me.ok === true && Array.isArray(me.purchases) ? me.purchases : [])
      setPhase(accountOk && me.ok === true && list.length ? { kind: 'choose' } : { kind: 'error', message: existing ? 'לא ניתן להמשיך ברכישה זו. בדקו את הרכישות בחשבון שלכם.' : 'רכישת קרדיטים אינה זמינה כרגע.' })
      if (accountOk && me.ok === true && list.length) {
        // Prices come from Paddle (localized, tax-aware). Never start an
        // actual checkout before the matching current quote is visible.
        try {
          const paddle = await loadPaddle(onPaddleEvent)
          const result = await paddle.PricePreview({ items: list.map((p) => ({ priceId: p.paddle_price_id, quantity: 1 })) })
          if (epoch !== session.current) return
          const valid = result.data.details.lineItems.filter(item =>
            list.some(p => p.paddle_price_id === item.price.id) && typeof item.formattedTotals.total === 'string' && item.formattedTotals.total.trim().length > 0)
          setPreview(Object.fromEntries(valid.map(item => [item.price.id, { total: item.formattedTotals.total, name: item.product?.name }])))
          setQuoteError(list.some(p => !valid.some(item => item.price.id === p.paddle_price_id)))
        } catch {
          if (epoch === session.current) setQuoteError(true)
        }
      }
    } catch {
      if (epoch === session.current) setPhase({ kind: 'error', message: 'רכישת קרדיטים אינה זמינה כרגע.' })
    }
  }

  const needsImmediate = IMMEDIATE_SERVICE_CONSENT_VERSION !== null
  const buy = async (pkg: Pkg) => {
    if (buying.current || !accepted || (needsImmediate && !immediateConsent) || !preview[pkg.paddle_price_id]?.total || phase.kind !== 'choose') return
    const epoch = session.current
    buying.current = true
    setPhase({ kind: 'creating' })
    try {
      const existing = resumeId.current
      const { ok, body, status } = await getJson(existing ? '/api/billing/resume' : '/api/billing/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(existing ? {transaction_id:existing} : {package_id:pkg.id}), disclosure_version: LEGAL_VERSIONS.purchaseDisclosure, accepted: true,
          ...(needsImmediate ? { immediate_service_consent: immediateConsent } : {}) }),
      })
      if (epoch !== session.current) return
      if (status === 428 && body.code === 'SITE_TERMS_REQUIRED') {
        // Recheck ownership/package and fetch a fresh localized quote; never
        // carry either consent forward or change a resume into a new checkout.
        refreshTermsOnRefusal(status)
        void open(existing)
        return
      }
      if (!ok || !body.transaction_id || (existing && body.transaction_id!==existing)) {
        setPhase({ kind: 'error', message: body.code === 'PURCHASE_RESTRICTED' ? 'לא ניתן לבצע רכישה בחשבון זה כרגע. אפשר לפנות לתמיכה.' : 'לא ניתן לפתוח את התשלום כרגע. נסו שוב.' })
        return
      }
      const paddle = await loadPaddle(onPaddleEvent)
      if (epoch !== session.current) return
      activeTransaction.current = body.transaction_id
      setPhase({ kind: 'checkout', transactionId: body.transaction_id })
      paddle.Checkout.open({ transactionId: body.transaction_id })
    } catch {
      if (epoch === session.current) setPhase({ kind: 'error', message: 'לא ניתן לפתוח את התשלום כרגע. נסו שוב.' })
    } finally {
      if (epoch === session.current) buying.current = false
    }
  }

  const close = () => {
    ++session.current
    buying.current = false
    activeTransaction.current = null
    setAccepted(false)
    setImmediateConsent(false)
    setPhase({ kind: 'idle' })
  }

  // Escape closes the dialog like the backdrop tap does.
  useEffect(() => {
    if (phase.kind === 'idle') return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [phase.kind])

  if (phase.kind === 'idle') {
    return trigger ? <button type="button" className={LINK} onClick={() => void open()}>קניית קרדיטים</button> : null
  }

  // A dialog of its own (not inside the account popover), portaled to <body>.
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4" onClick={(e) => { if (e.target === e.currentTarget) close() }}>
    <div role="dialog" aria-modal="true" aria-label="קניית קרדיטים" data-testid="buy-credits"
      className="max-h-[calc(100dvh-2rem)] w-full max-w-md space-y-3 overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--surface-panel)] p-5 text-sm shadow-[var(--shadow-premium)]">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-bold text-[var(--text)]">קניית קרדיטים</h2>
        <button type="button" aria-label="סגירה" onClick={close} className="flex min-h-11 min-w-11 items-center justify-center rounded-full px-2 text-lg leading-none text-[var(--text-muted)] hover:text-[var(--text)]">×</button>
      </div>
      <p className="text-xs text-[var(--text-muted)]">כל תשובה של העוזר החכם עולה קרדיט אחד.</p>
      {phase.kind === 'loading' && <p className="text-xs text-[var(--text-muted)]">טוען חבילות…</p>}
      {(phase.kind === 'choose' || phase.kind === 'creating' || phase.kind === 'checkout') && (
        <SiteTermsGate>
          <ul className="space-y-2">
            {packages.map((pkg) => (
              <li key={pkg.id}>
                <button type="button" dir="ltr" className={PKG} disabled={!accepted || (needsImmediate && !immediateConsent) || !preview[pkg.paddle_price_id]?.total || phase.kind !== 'choose'} onClick={() => void buy(pkg)}>
                  <span className="flex flex-col items-start">
                    <span className="font-semibold">{preview[pkg.paddle_price_id]?.name ?? `${pkg.credits} credits`}</span>
                    <span className="text-xs opacity-80">{pkg.credits.toLocaleString('en-US')} AI credits</span>
                  </span>
                  <span className="text-base font-bold tabular-nums">{preview[pkg.paddle_price_id]?.total ?? '…'}</span>
                </button>
              </li>
            ))}
          </ul>
          {resumeId.current && <p className="text-xs text-[var(--text-muted)]">זהו מחיר תצוגה עדכני. הסכום הסופי של הרכישה הקיימת יוצג בחלון התשלום של Paddle לפני החיוב.</p>}
          {quoteError && <p role="status" className="text-xs text-[var(--text-muted)]">לא ניתן היה לקבל מחיר עדכני לכל החבילות. ניתן לסגור ולפתוח מחדש כדי לנסות שוב.</p>}
          {/* REQUIRES LEGAL REVIEW: placeholder disclosure, versioned in shared/billing/legal_versions.ts */}
          <div data-testid="purchase-disclosure" className="space-y-1 text-[11px] leading-snug text-[var(--text-muted)]">
            {PURCHASE_DISCLOSURE_HE.map((line) => <p key={line}>{line}</p>)}
          </div>
          <label className="flex items-start gap-2 text-xs text-[var(--text)]">
            <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
            <span>קראתי ואני מסכים/ה ל<Link href="/terms" target="_blank" rel="noopener noreferrer" className="underline">תנאי השימוש</Link> ול<Link href="/refund-policy" target="_blank" rel="noopener noreferrer" className="underline">מדיניות ההחזרים</Link>. <Link href="/privacy" target="_blank" rel="noopener noreferrer" className="underline">מדיניות הפרטיות</Link>.</span>
          </label>
          {needsImmediate && <label className="flex items-start gap-2 text-xs text-[var(--text)]">
            <input type="checkbox" checked={immediateConsent} onChange={e => setImmediateConsent(e.target.checked)} />
            <span>{IMMEDIATE_SERVICE_CONSENT_HE}</span>
          </label>}
          {phase.kind === 'checkout' && <p role="status" className="text-xs text-[var(--text-muted)]">חלון התשלום של Paddle פתוח.</p>}
        </SiteTermsGate>
      )}
      {phase.kind === 'processing' && <PurchaseProgress />}
      {phase.kind === 'success' && (
        <div role="status" data-testid="purchase-success" className="space-y-3 py-2 text-center">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500 text-2xl text-white shadow-lg" aria-hidden="true">✓</span>
          <p className="text-lg font-bold text-[var(--text)]">+{phase.credits.toLocaleString('he-IL')} קרדיטים</p>
          <p className="text-xs text-[var(--text-muted)]">התשלום אומת מול Paddle והקרדיטים זמינים בחשבון.</p>
          <button type="button" className={BTN} onClick={close}>להתחיל להשתמש בעוזר</button>
        </div>
      )}
      {phase.kind === 'error' && <p role="status" className="text-xs text-[var(--text-muted)]">{phase.message}</p>}
      {purchases.length > 0 && (
        <div data-testid="purchase-history" className="space-y-1 border-t border-[var(--border)] pt-2">
          <p className="text-xs font-semibold text-[var(--text)]">הרכישות שלי</p>
          {purchases.map((p) => (
            <div key={p.payment_id} className="space-y-1">
              <p className="text-[11px] text-[var(--text-muted)]">
                {p.credits.purchased} נרכשו · {p.credits.consumed} נוצלו · {p.credits.unused} זמינים{p.credits.revoked ? ` · ${p.credits.revoked} בוטלו` : ''}
                {STATUS_HE[p.status] && p.status !== 'completed' ? ` · ${STATUS_HE[p.status]}` : ''}
              </p>
              <RefundRequest purchase={p} onSent={(refund) => setPurchases((all) => all.map((x) => (x.payment_id === p.payment_id ? { ...x, refund_request: refund } : x)))} />
            </div>
          ))}
        </div>
      )}
      <Link href="/refund-policy" className="block text-center text-[11px] text-[var(--text-muted)] underline hover:text-[var(--purple)]">מדיניות החזרים</Link>
    </div>
    </div>,
    document.body,
  )
}

/**
 * "בקשת החזר" for one purchase. Sends a request to Syllo staff (an admin case) —
 * nothing is refunded here; a refund is issued in Paddle after review.
 */
function RefundRequest({ purchase, onSent }: { purchase: Purchase; onSent(refund: NonNullable<Purchase['refund_request']>): void }) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  if (purchase.status === 'refunded' || purchase.status === 'chargeback') return null
  const caseStatus = purchase.refund_request?.case_status
  // Staff asked the customer for more: the same form appends their answer to the case.
  const replying = caseStatus === 'awaiting_customer'
  const pending = caseStatus != null && caseStatus !== 'resolved' && !replying

  const send = async () => {
    setBusy(true)
    setMessage(null)
    try {
      const { ok, body } = await getJson('/api/billing/refund-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payment_id: purchase.payment_id, reason: reason.trim() }),
      })
      if (ok) {
        setOpen(false)
        setReason('')
        setMessage('הבקשה נשלחה. נחזור אליך באימייל של החשבון.')
        onSent({ case_status: body.case_status ?? 'open', requested_at: new Date().toISOString() })
      } else {
        setMessage(body.code === 'TOO_MANY_REQUESTS' ? 'כבר נשלחו כמה בקשות על רכישה זו. נחזור אליך בהקדם.'
          : body.code === 'ALREADY_REFUNDED' ? 'הרכישה הזו כבר הוחזרה.'
            : 'לא ניתן לשלוח את הבקשה כרגע. נסו שוב.')
      }
    } catch {
      setMessage('לא ניתן לשלוח את הבקשה כרגע. נסו שוב.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="text-[11px]">
      {purchase.refund_request && <p role="status" className="text-[var(--text)]">{REFUND_CASE_HE[purchase.refund_request.case_status] ?? REFUND_CASE_HE.open}</p>}
      {!pending && !open && (
        <button type="button" className="font-semibold text-[var(--purple)] underline" onClick={() => { setOpen(true); setMessage(null) }}>{replying ? 'הוספת פרטים לבקשה' : 'בקשת החזר'}</button>
      )}
      {open && (
        <form className="space-y-1" onSubmit={(e) => { e.preventDefault(); void send() }}>
          <label className="block space-y-1">
            <span className="text-[var(--text)]">{replying ? 'מה תרצה/י להוסיף לבקשה?' : 'למה את/ה מבקש/ת החזר?'}</span>
            <textarea className="w-full rounded-lg border border-[var(--border)] bg-transparent p-2 text-xs text-[var(--text)]" rows={3}
              required minLength={3} maxLength={REFUND_REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <p className="text-[var(--text-muted)]">הבקשה נבדקת ידנית. הקרדיטים נשארים בחשבון עד שהחזר מאושר.</p>
          <div className="flex gap-2">
            <button type="submit" className="rounded-lg bg-[var(--purple-strong)] px-3 py-1 font-semibold text-white disabled:opacity-60" disabled={busy || reason.trim().length < 3}>שליחת בקשה</button>
            <button type="button" className="rounded-lg px-3 py-1 text-[var(--text-muted)]" disabled={busy} onClick={() => setOpen(false)}>ביטול</button>
          </div>
        </form>
      )}
      {message && <p role="status" className="text-[var(--text-muted)]">{message}</p>}
    </div>
  )
}

/** Verification in progress: the balance changes only after the server processes Paddle's signed webhook. */
function PurchaseProgress() {
  const steps = [
    { label: 'התשלום התקבל ב-Paddle', done: true },
    { label: 'אימות מאובטח של התשלום', done: false },
    { label: 'הוספת הקרדיטים לחשבון', done: false },
  ]
  return (
    <div role="status" aria-live="polite" data-testid="purchase-progress" className="space-y-3 py-1">
      <ol className="space-y-2">
        {steps.map((step, i) => {
          const active = !step.done && (i === 0 || steps[i - 1].done)
          return (
            <li key={step.label} className="flex items-center gap-3 text-sm">
              <span aria-hidden="true" className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                step.done ? 'bg-emerald-500 text-white'
                  : active ? 'border-2 border-[var(--purple)] border-t-transparent animate-spin'
                    : 'border border-[var(--border)] text-[var(--text-muted)]'}`}>
                {step.done ? '✓' : active ? '' : i + 1}
              </span>
              <span className={step.done || active ? 'text-[var(--text)]' : 'text-[var(--text-muted)]'}>{step.label}</span>
            </li>
          )
        })}
      </ol>
      <p className="text-xs text-[var(--text-muted)]">זה לוקח בדרך כלל כמה שניות. אפשר לסגור את החלון — הקרדיטים יתווספו גם כך.</p>
    </div>
  )
}
