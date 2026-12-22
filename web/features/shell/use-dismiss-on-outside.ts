'use client'

import { useEffect, type RefObject } from 'react'

/**
 * Close a floating panel when the student taps/clicks anywhere outside it or
 * presses Escape. Without this a header popover stays open on top of the page
 * (on phones it covers most of the screen) and silently swallows taps meant
 * for the buttons underneath it.
 */
export function useDismissOnOutside(
  open: boolean,
  // One element, or several when the floating part is portalled to <body>
  // (then it is no longer a DOM descendant of its trigger, and a tap on it
  // must still count as "inside" or it would dismiss before the click).
  ref: RefObject<HTMLElement | null> | RefObject<HTMLElement | null>[],
  onDismiss: () => void,
) {
  useEffect(() => {
    if (!open) return
    const refs = Array.isArray(ref) ? ref : [ref]
    const onPointerDown = (event: PointerEvent) => {
      const inside = refs.some((r) => r.current?.contains(event.target as Node))
      if (!inside) onDismiss()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onDismiss()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open, ref, onDismiss])
}
