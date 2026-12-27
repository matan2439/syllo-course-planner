'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Internal billing console. Access is enforced by the server (developers only);
 * this page only renders what /api/billing/admin/* returns.
 */

type Json = Record<string, any>
const CARD = 'rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4'
const BTN = 'inline-flex min-h-11 items-center justify-center rounded-lg border border-[var(--border)] px-3 py-2 text-sm font-semibold text-[var(--text)] hover:border-[var(--purple)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--purple)] disabled:opacity-50'

const HEALTH: Record<string, { label: string; tone: string }> = {
  normal: { label: 'אין התראות פתוחות או חריגות שזוהו', tone: 'border-emerald-600' },
  review: { label: 'יש מקרים שמחכים לבדיקה', tone: 'border-amber-600' },
  critical: { label: 'נדרשת בדיקה מיידית', tone: 'border-red-600' },
}

async function api(path: string, init?: RequestInit): Promise<Json> {
  const res = await fetch(`/api/billing/admin/${path}`, { credentials: 'same-origin', ...init })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(body.code ?? `HTTP ${res.status}`), { status: res.status })
  return body
}
const post = (path: string, body: Json) =>
  api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

/** Format Paddle minor units without combining currencies (including zero- and three-decimal currencies). */
function money(amount: unknown, currency: unknown): string {
  if ((typeof amount !== 'number' && typeof amount !== 'string') || String(amount).trim() === '') return '—'
  const n = Number(amount)
  if (!Number.isSafeInteger(n) || typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) return `${amount} ${currency ?? ''} (יחידות מינימליות)`
  const format = new Intl.NumberFormat('he-IL', { style: 'currency', currency, currencyDisplay: 'code' })
  return format.format(n / (10 ** (format.resolvedOptions().maximumFractionDigits ?? 2)))
}

function date(value: unknown): string {
  if (typeof value !== 'string' && typeof value !== 'number') return '—'
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? '—' : new Intl.DateTimeFormat('he-IL', { dateStyle: 'short', timeStyle: 'short' }).format(d)
}

const labelOf = (labels: Record<string, string>, value: unknown) => typeof value === 'string' ? labels[value] ?? value : '—'
const PAYMENT_STATUS = {
  completed: 'הושלמה', checkout_created: 'ממתינה לתשלום', expired: 'פג תוקף', refunded: 'הוחזרה',
  partially_refunded: 'הוחזרה חלקית', disputed: 'במחלוקת', chargeback: 'הכחשת עסקה', failed: 'נכשלה', canceled: 'בוטלה',
}
const PACKAGE_NAMES = { credits_small: 'חבילה קטנה', credits_medium: 'חבילה בינונית', credits_large: 'חבילה גדולה' }
const CASE_STATUS = { open: 'פתוח', in_progress: 'בטיפול', awaiting_customer: 'ממתין ללקוח', resolved: 'סגור' }
const CASE_CODES = {
  refund_after_consumption: 'החזר לאחר שימוש', refund_request: 'בקשת החזר', chargeback: 'הכחשת עסקה',
  webhook_signature_invalid: 'חתימת webhook לא תקינה',
}
const RISK_STATUS = { normal: 'רגיל', review_required: 'דורש בדיקה', payment_risk_restricted: 'רכישות חדשות מוגבלות' }
const REFUND_BLOCK = {
  REFUND_POLICY_NOT_APPROVED: 'מדיניות ההחזרים טרם אושרה',
  WRONG_ENVIRONMENT: 'סביבת התשלום אינה תואמת',
  PAYMENT_NOT_COMPLETED: 'הרכישה לא הושלמה',
  PAYMENT_DISPUTED: 'הרכישה במחלוקת',
  NOTHING_TO_REFUND: 'אין סכום זמין להחזר',
}

function Stat({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="min-w-0 rounded-xl border border-[var(--border)] p-3">
      <p className="text-xs text-[var(--text-muted)]">{label}</p>
      <p className="mt-1 break-words text-2xl font-bold tabular-nums text-[var(--text)]">{String(value ?? '—')}</p>
    </div>
  )
}

function Tag({ children, tone = 'quiet' }: { children: React.ReactNode; tone?: 'quiet' | 'warn' | 'critical' }) {
  const border = tone === 'critical' ? 'border-red-600' : tone === 'warn' ? 'border-amber-600' : 'border-[var(--border)]'
  return <span className={`inline-flex rounded-full border px-2 py-1 text-xs font-semibold ${border}`}>{children}</span>
}

/**
 * Every admin mutation needs a reason (the server rejects < 3 characters). Asked in
 * the page, not with window.prompt: embedded browsers may block prompt/confirm,
 * which made actions silently do nothing. Resolves null when cancelled.
 */
const REASON_EVENT = 'syllo:admin-reason'
const REASON_MIN = 3
type ReasonRequest = { question: string; resolve(reason: string | null): void }
const askReason = (question: string) =>
  new Promise<string | null>((resolve) => window.dispatchEvent(new CustomEvent<ReasonRequest>(REASON_EVENT, { detail: { question, resolve } })))

/** Mounted once at the page root; answers askReason(). */
function ReasonDialog() {
  const [request, setRequest] = useState<ReasonRequest | null>(null)
  const [text, setText] = useState('')
  useEffect(() => {
    const onAsk = (ev: Event) => {
      const next = (ev as CustomEvent<ReasonRequest>).detail
      setRequest((current) => { current?.resolve(null); return next }) // a newer question cancels an unanswered one
      setText('')
    }
    window.addEventListener(REASON_EVENT, onAsk)
    return () => window.removeEventListener(REASON_EVENT, onAsk)
  }, [])
  if (!request) return null
  const done = (reason: string | null) => { request.resolve(reason); setRequest(null) }
  const reason = text.trim()
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-4">
      <form role="dialog" aria-modal="true" aria-label={request.question} className="w-full max-w-md space-y-2 rounded-2xl border border-[var(--border)] bg-[var(--surface-panel)] p-4 text-sm"
        onSubmit={(ev) => { ev.preventDefault(); if (reason.length >= REASON_MIN) done(reason) }}>
        <label className="block space-y-1">
          <span className="font-semibold">{request.question}</span>
          <textarea autoFocus aria-label="סיבה" className="h-20 w-full rounded border border-[var(--border)] bg-[var(--surface)] p-2 text-xs"
            value={text} onChange={(ev) => setText(ev.target.value)} onKeyDown={(ev) => { if (ev.key === 'Escape') done(null) }} />
        </label>
        {reason.length < REASON_MIN && <p className="text-xs text-[var(--text-muted)]">נדרשת סיבה של {REASON_MIN} תווים לפחות.</p>}
        <div className="flex gap-2">
          <button type="submit" className={BTN} disabled={reason.length < REASON_MIN}>אישור</button>
          <button type="button" className={BTN} onClick={() => done(null)}>ביטול</button>
        </div>
      </form>
    </div>
  )
}

function PaymentDetail({ id, onClose, onChanged }: { id: string; onClose(): void; onChanged(): void }) {
  const [detail, setDetail] = useState<Json | null>(null)
  const [tab, setTab] = useState<'timeline' | 'evidence'>('timeline')
  const [detailError, setDetailError] = useState('')
  const [changingRisk, setChangingRisk] = useState(false)
  useEffect(() => { api(`payment?id=${encodeURIComponent(id)}`).then(setDetail, () => setDetail({ error: true })) }, [id])
  if (!detail) return <p className="text-sm">טוען…</p>
  if (detail.error) return <p className="text-sm">לא ניתן לטעון את הרכישה.</p>
  const e = detail.evidence
  return (
    <section className={CARD + ' space-y-3'} data-testid="payment-detail" aria-label="פרטי רכישה">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-bold">רכישה #{e.purchase.payment_id}</h2>
        <button type="button" className={BTN} onClick={onClose}>סגירה</button>
      </div>
      <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
        {[
          ['מזהה חשבון', e.purchase.syllo_user_id], ['מזהה עסקה ב-Paddle', e.purchase.paddle_transaction_id], ['חבילה', labelOf(PACKAGE_NAMES, e.purchase.package_id)],
          ['סכום הרכישה', money(e.purchase.amount_total, e.purchase.currency)], ['מצב רכישה', labelOf(PAYMENT_STATUS, e.purchase.status)],
          ['סכום שהוחזר', money(e.purchase.refunded_amount, e.purchase.currency)], ['מחלוקת', e.purchase.dispute_state === 'none' ? 'אין' : e.purchase.dispute_state],
          ['קרדיטים שנרכשו', e.credits.purchased], ['קרדיטים שנוצלו', e.credits.consumed], ['קרדיטים זמינים', e.credits.unused], ['קרדיטים שבוטלו', e.credits.revoked],
          ['מועד הרכישה', date(e.purchase.purchased_at)], ['גרסת תנאי שימוש', e.purchase.terms_accepted?.purchase_disclosure],
          ['גרסת מדיניות', e.policy_decisions.at(-1)?.policy_version ?? '—'], ['סיכון חשבון', labelOf(RISK_STATUS, detail.risk?.payment_risk_state)],
        ].map(([k, v]) => (
          <div key={String(k)}><dt className="text-[var(--text-muted)]">{k}</dt><dd className="break-all"><bdi>{String(v ?? '—')}</bdi></dd></div>
        ))}
      </dl>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={BTN} disabled={tab === 'timeline'} onClick={() => setTab('timeline')}>ציר זמן</button>
        <button type="button" className={BTN} disabled={tab === 'evidence'} onClick={() => setTab('evidence')}>ראיות</button>
        <a className={BTN} href={`/api/billing/admin/evidence?id=${encodeURIComponent(id)}`}>JSON ↓</a>
        <a className={BTN} href={`/api/billing/admin/evidence?id=${encodeURIComponent(id)}&format=text`}>סיכום טקסט ↓</a>
      </div>
      {tab === 'timeline' ? (
        <ol className="space-y-1 text-xs" dir="ltr">
          {detail.timeline.map((t: Json, i: number) => (
            <li key={i} className="flex flex-wrap gap-2 break-words"><span className="font-mono text-[var(--text-muted)]">{t.at}</span><span className="w-20 shrink-0 font-semibold">{t.kind}</span><span>{t.label}</span></li>
          ))}
        </ol>
      ) : (
        <div className="space-y-2 text-xs" dir="ltr">
          <p>{e.statement}</p>
          <div className="overflow-x-auto"><table className="w-full text-start">
            <thead><tr className="text-[var(--text-muted)]"><th>Delivered at</th><th>Operation</th><th>Endpoint</th><th>Model</th><th>Credits</th><th>Tokens in/out</th></tr></thead>
            <tbody>
              {e.service_delivery.operations.map((o: Json) => (
                <tr key={o.operation_id} className="font-mono"><td>{o.delivered_at}</td><td>{o.operation_id}</td><td>{o.endpoint}</td><td>{o.model}</td><td>{o.credits_from_this_purchase}</td><td>{o.input_tokens ?? '?'}/{o.output_tokens ?? '?'}</td></tr>
              ))}
            </tbody>
          </table></div>
        </div>
      )}
      {detail.alerts.length > 0 && <p className="text-xs">התראות: {detail.alerts.map((a: Json) => `${a.code} (${a.status})`).join(', ')}</p>}
      {detail.refund_suggestion && (
        <RefundSuggestion id={id} s={detail.refund_suggestion} onDone={async () => { onChanged(); setDetail(await api(`payment?id=${encodeURIComponent(id)}`)) }} />
      )}
      {detailError && <p role="alert" className="text-sm">{detailError}</p>}
      {e.purchase.syllo_user_id && (
        <label className="flex flex-wrap items-center gap-2 text-sm">
          מצב סיכון לחשבון (משפיע רק על רכישות חדשות):
          <select
            aria-label="מצב סיכון"
            disabled={changingRisk}
            className="rounded border border-[var(--border)] bg-[var(--surface)] px-1"
            value={detail.risk?.payment_risk_state ?? 'normal'}
            onChange={async (ev) => {
              const state = ev.target.value
              const reason = await askReason('סיבה לשינוי מצב הסיכון:')
              if (!reason) return
              setChangingRisk(true); setDetailError('')
              try {
                await post('risk-state', { user_id: e.purchase.syllo_user_id, state, reason })
                onChanged()
                setDetail(await api(`payment?id=${encodeURIComponent(id)}`))
              } catch { setDetailError('שינוי מצב הסיכון נכשל. רעננו את הנתונים ונסו שוב.') }
              finally { setChangingRisk(false) }
            }}
          >
            {Object.entries(RISK_STATUS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      )}
    </section>
  )
}

/**
 * Proportional partial refund: amount_total × unused / granted. Issuing it asks Paddle
 * for the money only; credits are revoked when Paddle's adjustment webhook arrives.
 */
function RefundSuggestion({ id, s, onDone }: { id: string; s: Json; onDone(): void }) {
  const [msg, setMsg] = useState<string | null>(null)
  const [issuing, setIssuing] = useState(false)
  const issue = async () => {
    // Confirming = giving the reason: no separate window.confirm (also blockable).
    const reason = await askReason(`להחזיר ${money(s.amount, s.currency)} דרך Paddle? הפעולה שולחת החזר כספי אמיתי ללקוח. סיבת ההחזר (תוצג ב-Paddle):`)
    if (!reason) return
    setIssuing(true)
    try {
      const r = await post('refunds/partial', { id, amount: s.amount, reason })
      setMsg(`נוצר ${r.adjustment_id} (${r.status}). הקרדיטים יבוטלו כשהאישור יגיע מ-Paddle.`)
    } catch (err) {
      setMsg(`נכשל: ${(err as Error).message}`)
    }
    finally { setIssuing(false) }
    onDone()
  }
  return (
    <div className="space-y-1 text-xs" data-testid="refund-suggestion">
      <p className="font-semibold">החזר יחסי מוצע: <bdi>{money(s.amount, s.currency)}</bdi></p>
      <p className="text-[var(--text-muted)]">לפי {s.unused} מתוך {s.granted} הקרדיטים שלא נוצלו, בכפוף למדיניות ההחזרים.</p>
      {s.blocked && <p className="font-semibold">לא ניתן להנפיק החזר: {labelOf(REFUND_BLOCK, s.blocked)}</p>}
      <button type="button" className={BTN} disabled={issuing || !!s.blocked} title={s.blocked ?? undefined} onClick={() => void issue()}>
        החזר חלקי
      </button>
      {msg && <p role="status">{msg}</p>}
    </div>
  )
}

const CASE_STATUSES =['open', 'in_progress', 'awaiting_customer', 'resolved'] as const

/** One case (a billing_alerts row): facts, suggested reply, notes, status, history. Nothing is sent from here. */
function CaseDetail({ id, onClose, onChanged, onOpenPayment }: { id: string; onClose(): void; onChanged(): void; onOpenPayment(id: string): void }) {
  const [detail, setDetail] = useState<Json | null>(null)
  const [draft, setDraft] = useState('')
  const [copied, setCopied] = useState(false)
  const [caseError, setCaseError] = useState('')
  const reload = useCallback(async () => {
    try { const d = await api(`case?id=${encodeURIComponent(id)}`); setDetail(d); setDraft(d.draft) } catch { setDetail({ error: true }) }
  }, [id])
  useEffect(() => { void reload() }, [reload])
  if (!detail) return <p className="text-sm">טוען…</p>
  if (detail.error) return <p className="text-sm">לא ניתן לטעון את התיק.</p>
  const c = detail.case
  const change = async (fn: () => Promise<unknown>) => {
    setCaseError('')
    try { await fn(); await reload(); onChanged() } catch { setCaseError('הפעולה נכשלה. ניתן לנסות שוב.') }
  }
  return (
    <section className={CARD + ' space-y-3'} data-testid="case-detail">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-bold">תיק #{c.id} · {labelOf(CASE_CODES, c.code)}</h2>
        <button type="button" className={BTN} onClick={onClose}>סגירה</button>
      </div>
      {caseError && <p role="alert" className="text-sm">{caseError}</p>}
      <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
        {[['מצב', labelOf(CASE_STATUS, c.case_status)], ['דחיפות', c.severity === 'critical' ? 'קריטי' : 'לבדיקה'], ['אימייל לקוח', c.customer_email], ['סיבה', c.reason],
          ['פתיחת התיק', date(c.created_at)], ['מזהה חשבון', c.user_id]].map(([k, v]) => (
          <div key={String(k)}><dt className="text-[var(--text-muted)]">{k}</dt><dd className="break-all"><bdi>{String(v ?? '—')}</bdi></dd></div>
        ))}
      </dl>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {c.payment_id && <button type="button" className={BTN} onClick={() => onOpenPayment(String(c.payment_id))}>רכישה #{c.payment_id}</button>}
        {c.payment_id && <a className={BTN} href={`/api/billing/admin/evidence?id=${encodeURIComponent(c.payment_id)}`}>ראיות JSON ↓</a>}
        {detail.evidence?.purchase.paddle_transaction_id && <span className="font-mono" dir="ltr">Paddle {detail.evidence.purchase.paddle_transaction_id}</span>}
        <label className="flex items-center gap-1">
          מצב:
          <select aria-label="מצב התיק" className="rounded border border-[var(--border)] bg-[var(--surface)] px-1" value={c.case_status}
            onChange={async (ev) => { const next = ev.target.value; const reason = await askReason('סיבה לשינוי מצב התיק:'); if (reason) void change(() => post('cases/status', { id, case_status: next, reason })) }}>
            {CASE_STATUSES.map((s) => <option key={s} value={s}>{CASE_STATUS[s]}</option>)}
          </select>
        </label>
      </div>
      {c.details && <details className="text-xs"><summary className="cursor-pointer">פרטים טכניים</summary><pre className="mt-1 whitespace-pre-wrap break-all" dir="ltr">{JSON.stringify(c.details, null, 2)}</pre></details>}
      {detail.timeline.length > 0 && (
        <ol className="space-y-1 text-xs" dir="ltr">
          {detail.timeline.map((t: Json, i: number) => (
            <li key={i} className="flex flex-wrap gap-2 break-words"><span className="font-mono text-[var(--text-muted)]">{t.at}</span><span className="w-20 shrink-0 font-semibold">{t.kind}</span><span>{t.label}</span></li>
          ))}
        </ol>
      )}
      <div className="space-y-1">
        <p className="text-xs font-semibold">טיוטת תשובה {detail.draft_saved ? '(נשמרה)' : '(נוצרה אוטומטית)'} — לבדיקה ושליחה ידנית</p>
        <textarea aria-label="טיוטת תשובה" className="h-56 w-full rounded border border-[var(--border)] bg-[var(--surface)] p-2 font-mono text-xs" value={draft} onChange={(ev) => setDraft(ev.target.value)} />
        <div className="flex flex-wrap gap-2">
          <button type="button" className={BTN} onClick={async () => { await navigator.clipboard?.writeText(draft).catch(() => undefined); setCopied(true) }}>{copied ? 'הועתק' : 'העתקה'}</button>
          <button type="button" className={BTN} onClick={() => void change(() => post('cases/draft', { id, draft, reason: 'draft edited by admin' }))}>שמירת הטיוטה</button>
          <button type="button" className={BTN} onClick={() => void change(() => post('cases/draft', { id, reason: 'regenerate draft from record' }))}>יצירה מחדש</button>
        </div>
      </div>
      <div className="space-y-1 text-xs">
        <p className="font-semibold">הערות פנימיות</p>
        <ul className="space-y-0.5" dir="ltr">{c.notes.map((n: Json, i: number) => <li key={i}><span className="font-mono text-[var(--text-muted)]">{n.at}</span> {n.text}</li>)}</ul>
        <button type="button" className={BTN} onClick={async () => { const note = await askReason('הערה פנימית:'); if (note) void change(() => post('cases/note', { id, reason: note })) }}>הוספת הערה</button>
      </div>
      {detail.actions.length > 0 && (
        <ul className="space-y-0.5 text-xs" dir="ltr">
          {detail.actions.map((a: Json) => <li key={a.id}><span className="font-mono text-[var(--text-muted)]">{a.created_at}</span> {a.action} — {a.reason}</li>)}
        </ul>
      )}
    </section>
  )
}

const PAYMENT_FILTERS = [['', 'כל המצבים'], ['completed', 'הושלמו'], ['checkout_created', 'ממתינות לתשלום'], ['canceled', 'בוטלו'], ['expired', 'פג תוקפן'], ['refunded', 'הוחזרו'], ['partially_refunded', 'הוחזרו חלקית'], ['disputed', 'במחלוקת'], ['chargeback', 'הכחשות עסקה'], ['failed', 'נכשלו']] as const

function PaymentRow({ payment: p, onOpen }: { payment: Json; onOpen(id: string): void }) {
  return (
    <li className="rounded-xl border border-[var(--border)] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" className={BTN} onClick={() => onOpen(String(p.id))}>פרטי רכישה #{p.id}</button>
        <div className="flex flex-wrap gap-1">
          <Tag>{labelOf(PAYMENT_STATUS, p.status)}</Tag>
          {p.environment === 'sandbox' && <Tag tone="warn">סביבת בדיקה</Tag>}
          {p.manual_review_required && <Tag tone="warn">נדרשת בדיקה</Tag>}
        </div>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
        <div><dt className="text-xs text-[var(--text-muted)]">חבילה</dt><dd>{labelOf(PACKAGE_NAMES, p.package_id)}</dd></div>
        <div><dt className="text-xs text-[var(--text-muted)]">סכום הרכישה</dt><dd className="font-semibold"><bdi>{money(p.amount_total, p.currency)}</bdi></dd></div>
        <div><dt className="text-xs text-[var(--text-muted)]">סכום שהוחזר</dt><dd><bdi>{money(p.refunded_amount, p.currency)}</bdi></dd></div>
        <div><dt className="text-xs text-[var(--text-muted)]">קרדיטים</dt><dd className="flex flex-col gap-0.5 tabular-nums">
          <span>נרכשו: <b>{p.credits_purchased ?? '—'}</b></span>
          <span>נוצלו: <b>{p.credits_consumed ?? '—'}</b></span>
          <span>בוטלו: <b>{p.credits_revoked ?? '—'}</b></span>
        </dd></div>
      </dl>
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--text-muted)]">
        <span>{date(p.completed_at ?? p.created_at)}</span>
        {p.user_id && <span className="break-all">חשבון: <bdi>{p.user_id}</bdi></span>}
        {p.paddle_transaction_id && <span className="break-all">Paddle: <bdi>{p.paddle_transaction_id}</bdi></span>}
      </div>
    </li>
  )
}

function CustomerDirectory({ refreshKey, onForbidden }: { refreshKey: string | null; onForbidden(): void }) {
  const [opened, setOpened] = useState(false)
  const [input, setInput] = useState('')
  const [query, setQuery] = useState('')
  const [cursors, setCursors] = useState<string[]>([''])
  const [data, setData] = useState<Json | null>(null)
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)
  const cursor = cursors.at(-1) ?? ''
  useEffect(() => {
    if (!opened) return
    let active = true
    setData(null); setError(false)
    const params = new URLSearchParams({ search: query, after: cursor })
    api(`customers?${params}`).then((result) => {
      if (active) setData(result)
    }, (err) => {
      if (!active) return
      if ([401, 403].includes(err.status)) onForbidden()
      else setError(true)
    })
    return () => { active = false }
  }, [opened, query, cursor, refreshKey, retry, onForbidden])

  return <section id="customers" aria-labelledby="customer-heading" className={CARD + ' scroll-mt-4 space-y-3'}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id="customer-heading" className="text-lg font-bold">כל החשבונות הרשומים</h2>
      <button type="button" className={BTN} aria-expanded={opened} aria-controls="customer-list" onClick={() => { setOpened(!opened); setData(null); setError(false) }}>{opened ? 'סגירת רשימת החשבונות' : 'פתיחת רשימת החשבונות'}</button>
    </div>
    <p className="text-sm text-[var(--text-muted)]">כולל משתמשים שטרם רכשו קרדיטים, וחשבונות פיתוח. החיפוש פועל על כלל החשבונות במסד הנתונים, לא רק על הרכישות האחרונות.</p>
    {opened && <div id="customer-list" className="space-y-3">
      <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => {
        event.preventDefault()
        setQuery(input.trim()); setCursors(['']); setData(null); setRetry((v) => v + 1)
      }}>
        <label className="min-w-0 flex-1 text-sm">
          <span className="block text-xs text-[var(--text-muted)]">חיפוש לפי אימייל או מזהה חשבון</span>
          <input type="search" aria-label="חיפוש בכל החשבונות" maxLength={200} className="mt-1 min-h-11 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2" value={input} onChange={(ev) => setInput(ev.target.value)} />
        </label>
        <button className={BTN} type="submit">חיפוש חשבונות</button>
      </form>
      <p className="text-xs text-[var(--text-muted)]">יתרה כוללת קרדיטים מכל הסוגים, כולל קרדיטים משוריינים. רכישות מסוכמות לפי סביבת תשלום ומטבע, לפני עמלות. עלות AI היא רק עלות שנרשמה עבור פעולות שסופקו; אין הערכה של עלות חסרה, עלות כוללת או רווח.</p>
      {error ? <div role="alert" className="text-sm">טעינת החשבונות נכשלה. <button className={BTN} onClick={() => setRetry((v) => v + 1)}>ניסיון חוזר</button></div>
        : !data ? <p role="status" className="text-sm">טוען חשבונות…</p>
        : <>
          <p role="status" className="text-sm">עמוד {cursors.length} · {data.customers.length} חשבונות בעמוד{query ? <> · חיפוש: <bdi>{query}</bdi></> : ''}</p>
          {data.customers.length === 0 && <p className="text-sm">לא נמצאו חשבונות.</p>}
          <ul className="space-y-2">
            {data.customers.map((c: Json) => <li key={c.id} className="rounded-xl border border-[var(--border)] p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="break-all font-semibold"><bdi>{c.email || c.id}</bdi></p>
                  {c.email && <details className="text-xs text-[var(--text-muted)]"><summary className="cursor-pointer">מזהה חשבון</summary><bdi className="break-all">{c.id}</bdi></details>}
                  <p className="text-xs text-[var(--text-muted)]">נרשם: {date(c.created_at)} · פעילות AI אחרונה שסופקה: {date(c.last_delivered_at)}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {c.role === 'developer' && <Tag>חשבון פיתוח</Tag>}
                  {c.billing_exempt && <Tag tone="warn">פטור מחיוב</Tag>}
                  <Tag>{labelOf(RISK_STATUS, c.payment_risk_state)}</Tag>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 lg:grid-cols-4">
                <Stat label="יתרה כוללת" value={c.balance} />
                <Stat label="קרדיטים משוריינים" value={c.reserved} />
                <Stat label="קרדיטים שנרכשו וזמינים" value={c.purchased_available} />
                <Stat label="פעולות AI שסופקו" value={c.delivered_operations} />
              </div>
              <div className="mt-3 space-y-1 text-sm">
                <p>רכישות חיות שהושלמו: <b>{c.payments_by_environment_currency.filter((m: Json) => m.environment === 'production').reduce((sum: number, m: Json) => sum + m.purchases, 0)}</b> · עלות AI מדווחת (USD): <bdi className="font-semibold">{c.recorded_delivered_cost_usd == null ? 'לא ידועה' : '$' + c.recorded_delivered_cost_usd}</bdi></p>
                <p className="text-xs text-[var(--text-muted)]">פעולות שסופקו עם עלות רשומה: {c.operations_with_recorded_cost} · ללא עלות רשומה: {c.delivered_without_recorded_cost} · פעולות ששוחררו ללא מסירה: {c.released_operations} (לא כלולות בעלות).</p>
              </div>
              <details className="mt-3 text-sm">
                <summary className="cursor-pointer font-semibold">פירוט סכומי רכישות לפי מטבע וסביבה</summary>
                {c.payments_by_environment_currency.length ? <ul className="mt-2 space-y-2">
                  {c.payments_by_environment_currency.map((m: Json) => <li key={m.environment + ':' + m.currency} className="rounded-lg border border-[var(--border)] p-2">
                    <p className="font-semibold">{m.environment === 'production' ? 'תשלום חי' : 'סביבת בדיקה'} · <bdi>{m.currency ?? 'מטבע לא ידוע'}</bdi> · {m.purchases} רכישות</p>
                    <p>סכום חיובים ידועים: <bdi>{money(m.gross, m.currency)}</bdi> · החזרים: <bdi>{money(m.refunded, m.currency)}</bdi></p>
                    {m.unknown_amounts > 0 && <p className="text-xs text-[var(--text-muted)]">{m.unknown_amounts} רכישות ללא סכום מתועד</p>}
                  </li>)}
                </ul> : <p className="mt-2 text-[var(--text-muted)]">אין רכישות שהושלמו.</p>}
              </details>
            </li>)}
          </ul>
          <div className="flex flex-wrap gap-2">
            <button className={BTN} disabled={cursors.length === 1} onClick={() => { setData(null); setCursors(cursors.slice(0, -1)) }}>עמוד קודם</button>
            <button className={BTN} disabled={!data.next_cursor} onClick={() => { setData(null); setCursors([...cursors, data.next_cursor]) }}>עמוד הבא</button>
          </div>
        </>}
    </div>}
  </section>
}

export default function BillingAdminPage() {
  const [overview, setOverview] = useState<Json | null>(null)
  const [alerts, setAlerts] = useState<Json[]>([])
  const [payments, setPayments] = useState<Json[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [selectedCase, setSelectedCase] = useState<string | null>(null)
  const [paymentFilter, setPaymentFilter] = useState('')
  const [search, setSearch] = useState('')
  const [paymentView, setPaymentView] = useState<'purchases' | 'accounts'>('purchases')
  const [caseView, setCaseView] = useState<'open' | 'resolved'>('open')
  const [runs, setRuns] = useState<Json[]>([])
  const [actions, setActions] = useState<Json[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(false)
  const [lastUpdated, setLastUpdated] = useState<string | null>(null)
  const query = useRef({ caseView, paymentFilter })
  query.current = { caseView, paymentFilter }
  const requestId = useRef(0)
  const paymentPane = useRef<HTMLDivElement>(null)
  const casePane = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (selected) { paymentPane.current?.focus(); paymentPane.current?.scrollIntoView?.({ block: 'start' }) }
  }, [selected])
  useEffect(() => {
    if (selectedCase) { casePane.current?.focus(); casePane.current?.scrollIntoView?.({ block: 'start' }) }
  }, [selectedCase])

  const clearUnauthorized = useCallback(() => {
    requestId.current += 1
    setOverview(null); setAlerts([]); setPayments([]); setRuns([]); setActions([]); setSelected(null); setSelectedCase(null)
    setLoading(false); setError('אין הרשאה.')
  }, [])
  const load = useCallback(async () => {
    const id = ++requestId.current
    const { caseView, paymentFilter } = query.current
    setLoading(true)
    try {
      const [o, a, p, r, h] = await Promise.all([
        api('overview'), api(`alerts?status=${caseView}`), api(`payments${paymentFilter ? `?status=${paymentFilter}` : ''}`),
        api('reconcile-runs'), api('actions'),
      ])
      if (id !== requestId.current) return
      setOverview(o); setAlerts(a.alerts); setPayments(p.payments); setRuns(r.runs); setActions(h.actions); setError(null)
      setLastUpdated(new Date().toISOString())
    } catch (e) {
      if (id !== requestId.current) return
      if ([401, 403].includes((e as { status?: number }).status ?? 0)) {
        // Never leave the prior financial snapshot on screen after the server refuses access.
        clearUnauthorized()
      } else setError('טעינה נכשלה. הנתונים, אם מוצגים, הם מהעדכון הקודם.')
    } finally { if (id === requestId.current) setLoading(false) }
  }, [clearUnauthorized])
  useEffect(() => { void load() }, [load, caseView, paymentFilter])
  useEffect(() => () => { requestId.current += 1 }, [])

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    try { await fn(); await load() } catch { setError('הפעולה נכשלה.') } finally { setBusy(false) }
  }
  const resolve = async (id: string) => {
    const reason = await askReason('סיבה לסגירת ההתראה:')
    if (reason) void act(() => post('alerts/resolve', { id, reason }))
  }
  const runReconcile = async () => {
    const reason = await askReason('סיבה להרצת התאמה ידנית:')
    if (reason) void act(() => post('reconcile', { reason }))
  }
  const openPayment = (id: string) => setSelected(id)
  const openCase = (id: string) => setSelectedCase(id)

  if (error && !overview) return <main dir="rtl" className="p-6 text-sm"><p role="alert">{error}</p><button className={BTN + ' mt-3'} onClick={() => void load()}>ניסיון חוזר</button></main>
  if (!overview) return <main dir="rtl" className="p-6 text-sm" role="status">טוען נתוני ניהול…</main>

  const health = HEALTH[overview.health] ?? HEALTH.critical
  const phrase = search.trim().toLowerCase()
  const matches = payments.filter((p) => !phrase || [p.id, p.user_id, p.paddle_transaction_id, p.package_id, labelOf(PACKAGE_NAMES, p.package_id)].some((v) => String(v ?? '').toLowerCase().includes(phrase)))
  const accounts = new Map<string, { account: string | null; payments: Json[] }>()
  for (const p of matches) {
    const key = p.user_id ? `account:${p.user_id}` : `purchase:${p.id}`
    const group = accounts.get(key) ?? { account: p.user_id ?? null, payments: [] as Json[] }
    group.payments.push(p); accounts.set(key, group)
  }

  return (
    <main dir="rtl" className="mx-auto max-w-6xl space-y-5 p-4 pb-12 text-[var(--text)] sm:p-6">
      <ReasonDialog />
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">ניהול Syllo</h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">תשלומים, קרדיטים ומקרים לטיפול. החזרים דורשים אישור מנומק.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-[var(--text-muted)]">{loading ? 'מעדכן…' : `עודכן ${date(lastUpdated)}`}</span>
          <button type="button" className={BTN} onClick={() => void load()} disabled={loading || busy}>רענון נתונים</button>
        </div>
      </header>
      <nav aria-label="ניווט במסך הניהול" className="flex flex-wrap gap-2">
        {[['overview', 'תמונת מצב'], ['cases', 'מקרים לטיפול'], ['customers', 'כל החשבונות'], ['purchases', 'רכישות וחשבונות'], ['history', 'היסטוריה']].map(([id, label]) =>
          <a key={id} href={`#${id}`} className={BTN}>{label}</a>)}
      </nav>
      {error && <p role="alert" className="rounded-xl border border-red-600 p-3 text-sm">{error}</p>}

      <section id="overview" aria-labelledby="overview-heading" className="scroll-mt-4 space-y-3">
        <h2 id="overview-heading" className="text-lg font-bold">תמונת מצב</h2>
        <div data-testid="health" className={`rounded-xl border-s-4 bg-[var(--surface)] p-4 ${health.tone}`}>
          <p className="font-bold">{health.label}</p>
          <p className="mt-1 text-sm">קריטי: {overview.open_alerts.critical} · לבדיקה: {overview.open_alerts.review} · חריגות ביומן הקרדיטים: {overview.invariant_violations}</p>
          <p className="mt-1 text-xs text-[var(--text-muted)]">בדיקת התאמה אחרונה: {overview.last_reconciliation ? `${date(overview.last_reconciliation.started_at)} · ${overview.last_reconciliation.status}` : 'טרם רצה'}.</p>
        </div>
        <div className="grid gap-3 lg:grid-cols-2">
          <section className={CARD + ' space-y-3'}>
            <h3 className="font-bold">רכישות וכספים</h3>
            <div className="grid grid-cols-2 gap-2">
              <Stat label="רכישות שהושלמו" value={overview.payments.purchases} />
              <Stat label="קרדיטים שנמכרו" value={overview.payments.credits_sold} />
              <Stat label="החזרים מלאים" value={overview.payments.refunds} />
              <Stat label="החזרים חלקיים" value={overview.payments.partial_refunds} />
            </div>
            {overview.money_by_currency.length ? <ul className="space-y-2" aria-label="סכומים לפי מטבע">
              {overview.money_by_currency.map((m: Json) => <li key={m.currency} className="rounded-xl border border-[var(--border)] p-3">
                <p className="text-sm font-semibold"><bdi>{m.currency}</bdi></p>
                <dl className="mt-2 grid grid-cols-2 gap-2 text-sm">
                  <div><dt className="text-xs text-[var(--text-muted)]">חויב בסך הכל</dt><dd className="font-semibold"><bdi>{money(m.gross, m.currency)}</bdi></dd></div>
                  <div><dt className="text-xs text-[var(--text-muted)]">הוחזר בסך הכל</dt><dd><bdi>{money(m.refunded, m.currency)}</bdi></dd></div>
                </dl>
              </li>)}
            </ul> : <p className="text-sm text-[var(--text-muted)]">אין סכומי רכישות להצגה.</p>}
            <p className="text-xs leading-relaxed text-[var(--text-muted)]">סכומי Paddle כוללים מסים לפי הצורך, לפני עמלות. אין כאן חישוב רווח או עלויות AI. המטבעות מוצגים בנפרד.</p>
          </section>
          <section className={CARD + ' space-y-3'}>
            <h3 className="font-bold">יתרות קרדיטים בתשלום</h3>
            <div className="grid grid-cols-2 gap-2">
              <Stat label="קרדיטים בתשלום שנוצלו" value={overview.purchased_credits.consumed} />
              <Stat label="קרדיטים בתשלום שלא נוצלו" value={overview.purchased_credits.unused} />
              <Stat label="קרדיטים שבוטלו" value={overview.purchased_credits.revoked} />
              <Stat label="החזר אחרי שימוש" value={overview.payments.refunds_after_consumption} />
            </div>
            <p className="text-sm">מחלוקות / הכחשות עסקה: <b>{overview.payments.disputes}</b></p>
            <p className="text-xs leading-relaxed text-[var(--text-muted)]">סכומים מצטברים של קרדיטים שנרכשו בלבד. יתרה זמינה אינה כוללת קרדיטים ששוריינו לשימוש. אין כאן נתוני כלל החשבונות או יתרות חינמיות.</p>
          </section>
        </div>
      </section>

      <section id="cases" className={CARD + ' scroll-mt-4 space-y-3'} aria-labelledby="cases-heading" aria-busy={loading}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="cases-heading" className="text-lg font-bold">מקרים לטיפול</h2>
          <button type="button" className={BTN} disabled={busy} onClick={() => void runReconcile()}>הרצת התאמה עכשיו</button>
        </div>
        <p className="text-sm text-[var(--text-muted)]">התראות קריטיות מופיעות קודם. פתחו תיק לפרטים, ראיות וטיוטת תשובה. הרצת התאמה בודקת את הרישומים מול Paddle.</p>
        <div className="flex flex-wrap gap-2" role="group" aria-label="סינון תיקים">
          <button type="button" className={BTN} aria-pressed={caseView === 'open'} disabled={caseView === 'open'} onClick={() => setCaseView('open')}>פתוחים</button>
          <button type="button" className={BTN} aria-pressed={caseView === 'resolved'} disabled={caseView === 'resolved'} onClick={() => setCaseView('resolved')}>סגורים</button>
        </div>
        {alerts.length === 0 ? <p className="text-sm text-[var(--text-muted)]">{caseView === 'open' ? 'אין התראות פתוחות.' : 'אין תיקים סגורים.'}</p> : (
          <ul className="space-y-2">
            {alerts.map((a) => (
              <li key={a.id} className="rounded-xl border border-[var(--border)] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1"><Tag tone={a.severity === 'critical' ? 'critical' : 'warn'}>{a.severity === 'critical' ? 'קריטי' : 'לבדיקה'}</Tag><Tag>{labelOf(CASE_STATUS, a.case_status)}</Tag></div>
                  <span className="text-xs text-[var(--text-muted)]">{date(a.details?.requested_at ?? a.created_at)}</span>
                </div>
                <p className="mt-2 font-semibold">#{a.id} · {labelOf(CASE_CODES, a.code)}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" className={BTN} onClick={() => openCase(String(a.id))}>פתיחת תיק #{a.id}</button>
                  {a.payment_id && <button type="button" className={BTN} onClick={() => openPayment(String(a.payment_id))}>רכישה #{a.payment_id}</button>}
                  {a.status === 'open' && <button type="button" className={BTN} disabled={busy} onClick={() => void resolve(String(a.id))}>סגירה</button>}
                </div>
                {a.details && <details className="mt-2 text-xs text-[var(--text-muted)]"><summary className="cursor-pointer">פרטי ההתראה הטכניים</summary><pre className="whitespace-pre-wrap break-all" dir="ltr">{JSON.stringify(a.details, null, 2)}</pre></details>}
              </li>
            ))}
          </ul>
        )}
        {selectedCase && <div ref={casePane} tabIndex={-1}><CaseDetail key={selectedCase} id={selectedCase} onClose={() => setSelectedCase(null)} onChanged={() => void load()} onOpenPayment={openPayment} /></div>}
      </section>

      <CustomerDirectory refreshKey={lastUpdated} onForbidden={clearUnauthorized} />

      <section id="purchases" className={CARD + ' scroll-mt-4 space-y-3'} aria-labelledby="purchases-heading" aria-busy={loading}>
        <h2 id="purchases-heading" className="text-lg font-bold">רכישות וחשבונות</h2>
        <p className="text-sm text-[var(--text-muted)]">עד 200 הרכישות האחרונות לפי הסינון. תצוגת החשבונות מבוססת על אותן רכישות, ואינה רשימה של כלל המשתמשים.</p>
        <div className="flex flex-wrap gap-2" role="group" aria-label="אופן הצגת רכישות">
          <button type="button" className={BTN} aria-pressed={paymentView === 'purchases'} disabled={paymentView === 'purchases'} onClick={() => setPaymentView('purchases')}>לפי רכישה</button>
          <button type="button" className={BTN} aria-pressed={paymentView === 'accounts'} disabled={paymentView === 'accounts'} onClick={() => setPaymentView('accounts')}>לפי חשבון</button>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="block text-sm">
            <span className="block text-xs text-[var(--text-muted)]">סינון לפי מצב</span>
            <select aria-label="סינון רכישות" className="mt-1 min-h-11 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2" value={paymentFilter} onChange={(ev) => setPaymentFilter(ev.target.value)}>
              {PAYMENT_FILTERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label className="block text-sm">
            <span className="block text-xs text-[var(--text-muted)]">חיפוש ברכישות שנטענו</span>
            <input aria-label="חיפוש ברכישות" type="search" className="mt-1 min-h-11 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2" placeholder="מזהה רכישה, חשבון, עסקה או חבילה" value={search} onChange={(ev) => setSearch(ev.target.value)} />
          </label>
        </div>
        {selected && <div ref={paymentPane} tabIndex={-1}><PaymentDetail key={selected} id={selected} onClose={() => setSelected(null)} onChanged={() => void load()} /></div>}
        <p role="status" className="text-xs text-[var(--text-muted)]">{loading ? 'טוען נתונים…' : `${matches.length} מתוך ${payments.length} רכישות שנטענו`}</p>
        {matches.length === 0 ? <p className="text-sm text-[var(--text-muted)]">{payments.length === 0 ? 'אין רכישות להצגה.' : 'לא נמצאו רכישות התואמות לחיפוש.'}</p> : paymentView === 'purchases' ? (
          <ul className="space-y-2">{matches.map((p) => <PaymentRow key={p.id} payment={p} onOpen={openPayment} />)}</ul>
        ) : (
          <ul className="space-y-2">
            {[...accounts.entries()].map(([key, group]) => <li key={key} className="rounded-xl border border-[var(--border)] p-3">
              <details>
                <summary className="min-h-11 cursor-pointer break-all text-sm font-semibold">{group.account ? <>חשבון <bdi>{group.account}</bdi></> : 'רכישה ללא חשבון מקושר'} · {group.payments.length} רכישות ברשימה</summary>
                <ul className="mt-2 space-y-2">{group.payments.map((p) => <PaymentRow key={p.id} payment={p} onOpen={openPayment} />)}</ul>
              </details>
            </li>)}
          </ul>
        )}
      </section>

      <section id="history" className="scroll-mt-4 space-y-3" aria-labelledby="history-heading">
        <h2 id="history-heading" className="text-lg font-bold">היסטוריית פעולות</h2>
        <details className={CARD + ' text-xs'}>
          <summary className="cursor-pointer text-base font-bold">היסטוריית התאמות ({runs.length})</summary>
          {runs.length === 0 ? <p className="mt-2">טרם רצה התאמה.</p> : <ul className="mt-2 space-y-2" dir="ltr">
            {runs.map((r) => (
              <li key={r.id} className="break-words">
                <span className="font-mono">#{r.id} {r.started_at} · {r.trigger} · {r.status} · checked {r.checked} · repaired {r.repaired} · escalated {r.escalated}</span>
                {Array.isArray(r.findings) && r.findings.length > 0 && <span className="text-[var(--text-muted)]"> — {r.findings.map((f: Json) => `${f.code}:${f.outcome}`).join(', ')}</span>}
              </li>
            ))}
          </ul>}
        </details>
        <details className={CARD + ' text-xs'}>
          <summary className="cursor-pointer text-base font-bold">היסטוריית פעולות מנהל ({actions.length})</summary>
          {actions.length === 0 ? <p className="mt-2">אין פעולות מנהל להצגה.</p> : <ul className="mt-2 space-y-1" dir="ltr">
            {actions.map((a) => <li key={a.id} className="break-words font-mono">{a.created_at} · {a.action} · {a.target} · {a.reason}</li>)}
          </ul>}
        </details>
      </section>
    </main>
  )
}
