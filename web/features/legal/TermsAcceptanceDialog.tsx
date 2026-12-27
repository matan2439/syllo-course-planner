'use client'

import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import {
  acceptanceRequest, samePublishedRelease, siteTermsAcceptResultSchema, type SiteTermsAcceptRequest,
  type SiteTermsAcceptResult, type SiteTermsStatus,
} from '../../../shared/legal/site_terms'
import { useLocale } from '../locale/LocaleProvider'

type RequiredStatus = Extract<SiteTermsStatus, { state: 'required' }>
type AcceptedStatus = Extract<SiteTermsStatus, { state: 'accepted' }>

/**
 * An unmounted component for the later legally reviewed release.
 * The caller must refresh status when the server owner changes. Server state,
 * not localStorage, is the source of truth for whether acceptance is required.
 */
export interface TermsAcceptanceDialogProps {
  status: SiteTermsStatus
  onAccept: (request: SiteTermsAcceptRequest) => Promise<SiteTermsAcceptResult>
  onAccepted: (status: AcceptedStatus) => void
  onDecline: () => void
  onRefresh: () => void
}

export default function TermsAcceptanceDialog(props: TermsAcceptanceDialogProps) {
  if (props.status.state !== 'required') return null
  // A fresh server challenge or release resets the unchecked form. An old
  // in-flight response must not approve a different owner/version on screen.
  const { status } = props
  return <AcceptanceForm key={status.challenge} {...props} status={status} />
}

function AcceptanceForm({ status, onAccept, onAccepted, onDecline, onRefresh }:
  Omit<TermsAcceptanceDialogProps, 'status'> & { status: RequiredStatus }) {
  const { t, dir } = useLocale()
  const dialog = useRef<HTMLDialogElement>(null)
  const checkbox = useRef<HTMLInputElement>(null)
  const active = useRef(false)
  const submitting = useRef(false)
  const confirmed = useRef(false)
  const [checked, setChecked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<'retry' | 'refresh' | null>(null)
  const titleId = useId()
  const descriptionId = useId()

  useEffect(() => {
    active.current = true
    const node = dialog.current
    node?.showModal()
    checkbox.current?.focus()
    return () => {
      active.current = false
      if (node?.open) node.close()
    }
  }, [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!checked || submitting.current || confirmed.current || error === 'refresh') return
    submitting.current = true
    setBusy(true)
    setError(null)
    try {
      const parsed = siteTermsAcceptResultSchema.safeParse(await onAccept(acceptanceRequest(status)))
      if (!active.current) return
      if (!parsed.success) { setError('retry'); return }
      const result = parsed.data
      if (result.ok) {
        // Do not treat a different release as a successful submission.
        const received = result.status.release
        const expected = status.release
        if (!samePublishedRelease(received, expected)) {
          setError('refresh')
          return
        }
        confirmed.current = true
        onAccepted(result.status)
        return
      }
      setError(result.code === 'INVALID_REQUEST' ? 'retry' : 'refresh')
    } catch {
      if (active.current) setError('retry')
    } finally {
      submitting.current = false
      if (active.current && !confirmed.current) setBusy(false)
    }
  }

  function decline() {
    // A request already sent is settled by the server; do not imply that
    // closing this UI cancels it. Wait for the verified response.
    if (!submitting.current && !confirmed.current) onDecline()
  }

  const linkClass = 'text-[var(--purple)] underline underline-offset-4'

  return (
    <dialog
      ref={dialog}
      dir={dir}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      className="m-auto w-[calc(100%-2rem)] max-w-md max-h-[calc(100%-2rem)] overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-[var(--text)] shadow-xl backdrop:bg-black/45"
      onCancel={(event) => { event.preventDefault(); decline() }}
    >
      <form onSubmit={submit} className="space-y-4" aria-busy={busy}>
        <h2 id={titleId} className="text-lg font-semibold">
          {t('לפני שממשיכים', 'Before you continue')}
        </h2>
        <p id={descriptionId} className="text-sm leading-relaxed text-[var(--text-muted)]">
          {t('אפשר לעיין במסמכים המלאים כאן. כדי להמשיך, יש לאשר את תנאי השימוש.', 'Review the full documents below. To continue, please accept the terms of use.')}
        </p>
        <ul className="space-y-2 text-sm">
          <li>
            <a href={status.release.terms.href} target="_blank" rel="noopener noreferrer" className={linkClass}>
              {t('תנאי שימוש (נפתח בחלון חדש)', 'Terms of use (opens in a new tab)')}
            </a>
            <span className="ms-2 text-xs text-[var(--text-muted)]"><bdi>{status.release.terms.version}</bdi></span>
          </li>
          <li>
            <a href={status.release.privacyNotice.href} target="_blank" rel="noopener noreferrer" className={linkClass}>
              {t('מדיניות פרטיות (נפתח בחלון חדש)', 'Privacy notice (opens in a new tab)')}
            </a>
            <span className="ms-2 text-xs text-[var(--text-muted)]"><bdi>{status.release.privacyNotice.version}</bdi></span>
          </li>
        </ul>
        <label className="flex min-h-11 items-start gap-3 rounded-lg border border-[var(--border)] p-3 text-sm">
          <input ref={checkbox} type="checkbox" checked={checked} disabled={busy}
            onChange={(event) => setChecked(event.currentTarget.checked)}
            className="mt-0.5 h-5 w-5 shrink-0 accent-[var(--purple)]" />
          <span>{t('קראתי את תנאי השימוש ואני מסכים/ה להם.', 'I have read and agree to the terms of use.')}</span>
        </label>
        {error && (
          <div role="alert" className="space-y-2 text-sm">
            <p>{error === 'refresh'
              ? t('יש לעדכן את פרטי האישור לפני שממשיכים.', 'Refresh the acceptance details before continuing.')
              : t('האישור לא נשמר. אפשר לנסות שוב.', 'Acceptance was not saved. Please try again.')}</p>
            {error === 'refresh' && <button type="button" onClick={onRefresh} className={linkClass}>
              {t('עדכון פרטים', 'Refresh details')}
            </button>}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={!checked || busy || error === 'refresh'}
            className="min-h-11 flex-1 rounded-xl bg-[var(--purple)] px-4 py-2 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">
            {busy ? t('שומר אישור…', 'Saving acceptance…') : t('אישור והמשך', 'Accept and continue')}
          </button>
          <button type="button" disabled={busy} onClick={decline}
            className="min-h-11 rounded-xl border border-[var(--border)] px-4 py-2 text-sm disabled:opacity-50">
            {t('לא כעת', 'Not now')}
          </button>
        </div>
      </form>
    </dialog>
  )
}
