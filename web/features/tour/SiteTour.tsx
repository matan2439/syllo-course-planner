'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocale } from '../locale/LocaleProvider'

/** Anyone (e.g. the profile menu) can relaunch the tour with this event. */
export const START_TOUR_EVENT = 'syllo:start-tour'
export const TOUR_DONE_KEY = 'syllo_tour_done'
export const tourOwnerKey = (ownerId: string) => `${TOUR_DONE_KEY}:account:${ownerId}`
function readTourProgress(ownerId: string | null | undefined) {
  // Legacy anonymous completion is not attributable to an account. Leave
  // it intact, while ensuring another account never inherits that flag.
  return localStorage.getItem(ownerId ? tourOwnerKey(ownerId) : TOUR_DONE_KEY)
}
export const startTour = () => window.dispatchEvent(new Event(START_TOUR_EVENT))

export type TourStep = {
  /** CSS selector of the element to highlight; missing → a centered card. */
  target?: string
  title: [he: string, en: string]
  body: [he: string, en: string]
  /** What the student can do here, one short line each. */
  points?: ReadonlyArray<[he: string, en: string]>
  /** Runs before the step is shown (switch a tab, open a panel). */
  prepare?: () => void
}

/**
 * A lightweight custom tour: a spotlight cut-out around the target, a card with Back/Next/Skip,
 * RTL-aware (logical positioning) and keyboard-operable. Completion (finish or skip) is remembered.
 */
export default function SiteTour({ steps, autoStart = false, ownerId }: { steps: readonly TourStep[]; autoStart?: boolean; ownerId?: string | null }) {
  const { t, dir } = useLocale()
  const [index, setIndex] = useState<number | null>(null)
  const [rect, setRect] = useState<DOMRect | null>(null)
  const cardRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const start = () => setIndex(0)
    window.addEventListener(START_TOUR_EVENT, start)
    if (autoStart) {
      try {
        const saved = readTourProgress(ownerId)
        if (saved !== '1') {
          const resumed = /^step:\d+$/.test(saved ?? '') ? Number(saved!.slice(5)) : 0
          setIndex(Math.min(resumed, Math.max(0, steps.length - 1)))
        }
      } catch { /* storage blocked: don't nag */ }
    }
    return () => window.removeEventListener(START_TOUR_EVENT, start)
  }, [autoStart, ownerId, steps.length])

  const finish = useCallback(() => {
    setIndex(null)
    try { localStorage.setItem(ownerId ? tourOwnerKey(ownerId) : TOUR_DONE_KEY, '1') } catch { /* best effort */ }
  }, [ownerId])
  useEffect(() => {
    if (index === null || !ownerId) return
    try {
      const key = tourOwnerKey(ownerId)
      if (localStorage.getItem(key) !== '1') localStorage.setItem(key, `step:${index}`)
    } catch { /* best effort */ }
  }, [index, ownerId])

  const step = index === null ? null : steps[index]
  // The parent rebuilds `steps` on every render; key all effects on the index so a step's
  // prepare() runs once per step, not on every parent re-render (that would fight the user).
  const stepRef = useRef(step)
  stepRef.current = step
  const target = step?.target
  const visibleTarget = useCallback(() => target
    ? Array.from(document.querySelectorAll<HTMLElement>(target)).find(el => el.offsetParent !== null || (el.getClientRects().length > 0 && getComputedStyle(el).position === 'fixed'))
    : undefined, [target])
  const measure = useCallback(() => {
    const el = visibleTarget()
    const next = el ? el.getBoundingClientRect() : null
    setRect((old) => old && next && old.top === next.top && old.left === next.left && old.width === next.width && old.height === next.height ? old : next)
  }, [visibleTarget])

  useEffect(() => {
    if (index === null) return
    stepRef.current?.prepare?.()
    // A timer, not rAF: rAF is paused in background tabs. Lets a tab switch render first.
    const timer = setTimeout(() => {
      visibleTarget()?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
      measure()
      cardRef.current?.focus()
    }, 50)
    return () => clearTimeout(timer)
  }, [index, visibleTarget, measure])

  useEffect(() => {
    if (index === null) return
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, true)
    return () => { window.removeEventListener('resize', measure); window.removeEventListener('scroll', measure, true) }
  }, [index, measure])

  if (index === null || !step) return null
  const last = index === steps.length - 1
  const back = dir === 'rtl' ? 'ArrowRight' : 'ArrowLeft'
  const forward = dir === 'rtl' ? 'ArrowLeft' : 'ArrowRight'
  const pad = 6
  // Below the target when it fits, else above it, else (a target taller than the screen) pinned
  // to the bottom edge; centered when there is no target. Always inside the viewport.
  const CARD_H = 220
  const fitsBelow = rect ? rect.bottom + pad + 10 + CARD_H < window.innerHeight : false
  const fitsAbove = rect ? rect.top - pad - 10 - CARD_H > 0 : false
  const cardStyle = !rect
    ? { top: '50%', left: '50%', transform: 'translate(-50%, -50%)' }
    : fitsBelow ? { top: rect.bottom + pad + 10, insetInlineStart: 16 }
    : fitsAbove ? { bottom: window.innerHeight - rect.top + pad + 10, insetInlineStart: 16 }
    : { bottom: 'calc(1rem + var(--planner-bottom-bar-offset, 0px))', insetInlineStart: 16 }

  return (
    <div className="site-tour" dir={dir}>
      {rect
        ? <div aria-hidden="true" className="site-tour-spotlight" style={{ top: rect.top - pad, left: rect.left - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 }} />
        : <div aria-hidden="true" className="site-tour-backdrop" />}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="site-tour-title"
        tabIndex={-1}
        className="site-tour-card"
        style={cardStyle}
        onKeyDown={(e) => {
          if (e.key === 'Tab') {
            const buttons = Array.from(cardRef.current?.querySelectorAll<HTMLButtonElement>('button:not([disabled])') ?? [])
            const first = buttons[0], lastButton = buttons[buttons.length - 1]
            if (e.shiftKey && (document.activeElement === first || document.activeElement === cardRef.current)) {
              e.preventDefault(); lastButton?.focus()
            } else if (!e.shiftKey && document.activeElement === lastButton) {
              e.preventDefault(); first?.focus()
            }
          } else if (e.key === 'Escape') finish()
          else if (e.key === forward && !last) setIndex(index + 1)
          else if (e.key === back && index > 0) setIndex(index - 1)
        }}
      >
        <div className="flex items-center gap-2">
          <div aria-hidden="true" className="h-1 flex-1 overflow-hidden rounded-full bg-[var(--border)]">
            <div className="h-full rounded-full bg-[var(--purple-strong)] transition-[width] duration-300" style={{ width: `${((index + 1) / steps.length) * 100}%` }} />
          </div>
          <p className="text-[11px] tabular-nums text-[var(--text-muted)]">{t(`${index + 1} מתוך ${steps.length}`, `${index + 1} of ${steps.length}`)}</p>
        </div>
        <h2 id="site-tour-title" className="mt-2 text-base font-bold">{t(...step.title)}</h2>
        <p className="mt-1 text-xs leading-5">{t(...step.body)}</p>
        {step.points && step.points.length > 0 && (
          <ul className="mt-2 flex flex-col gap-1 text-xs leading-5">
            {step.points.map((point, i) => (
              <li key={i} className="flex gap-1.5"><span aria-hidden="true" className="text-[var(--purple-strong)]">✓</span><span>{t(...point)}</span></li>
            ))}
          </ul>
        )}
        <div className="mt-3 flex items-center gap-2">
          <button type="button" onClick={finish} className="site-tour-skip">{t('דלג', 'Skip')}</button>
          <span className="flex-1" />
          <button type="button" disabled={index === 0} onClick={() => setIndex(index - 1)} className="site-tour-secondary">{t('הקודם', 'Back')}</button>
          <button type="button" onClick={() => (last ? finish() : setIndex(index + 1))} className="site-tour-primary">{last ? t('סיום', 'Done') : t('הבא', 'Next')}</button>
        </div>
      </div>
    </div>
  )
}
