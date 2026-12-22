'use client'

import { useAuth } from '../auth/AuthProvider'
import { BUY_CREDITS_UNAVAILABLE_HE, creditsPurchaseAvailable, openBuyCredits } from './ai_access'

/** Header chip with the remaining Syllo Credits; opens the purchase dialog. */
export default function CreditsChip() {
  const auth = useAuth()
  if (!auth.enabled || !auth.user || auth.profile?.billing_exempt || auth.creditBalance == null) return null
  const balance = auth.creditBalance
  const className = `inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold tabular-nums ${
    balance > 0
      ? 'border-[var(--purple)]/40 bg-[var(--purple)]/10 text-[var(--text)]'
      : 'border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300'}`
  const content = (<>
    <span aria-hidden="true" className="text-[var(--purple)]">✦</span>
    {balance.toLocaleString('he-IL')}
  </>)
  if (!creditsPurchaseAvailable()) {
    // Balance only, not a dead button: there is no checkout to open yet.
    return (
      <span data-testid="credits-chip" className={className} title={BUY_CREDITS_UNAVAILABLE_HE}
        aria-label={`קרדיטים שנותרו: ${balance}. ${BUY_CREDITS_UNAVAILABLE_HE}`}>
        {content}
      </span>
    )
  }
  return (
    <button
      type="button"
      data-testid="credits-chip"
      onClick={openBuyCredits}
      aria-label={`קרדיטים שנותרו: ${balance}. קניית קרדיטים`}
      title="קרדיטים שנותרו"
      className={`${className} focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--purple)] ${
        balance > 0 ? 'hover:border-[var(--purple)]' : 'hover:border-amber-500'}`}
    >
      {content}
    </button>
  )
}
