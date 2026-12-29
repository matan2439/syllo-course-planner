'use client'

import { useSyncExternalStore } from 'react'

const QUERY = '(max-width: 1023px)'
function subscribe(callback: () => void) {
  const media = window.matchMedia?.(QUERY)
  media?.addEventListener?.('change', callback)
  return () => media?.removeEventListener?.('change', callback)
}
const snapshot = () => window.matchMedia?.(QUERY)?.matches ?? false
export const useCompactPlanner = () => useSyncExternalStore(subscribe, snapshot, () => false)
