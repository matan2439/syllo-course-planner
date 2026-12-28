'use client'

/**
 * Approximate course-name picker — type a Hebrew course name (approximately: no
 * parens/nikkud, partial, small typos) and pick from a RANKED list; selections
 * are kept as chips. Resolves names to canonical ids for the planner. Reuses the
 * shared fuzzy matcher (course-name-match.ts) so every search bar ranks alike.
 *
 * The suggestion list is PORTALLED to <body> with fixed positioning measured
 * from the input. It used to be absolutely positioned inside the picker, but
 * every place this picker lives scrolls — the planner rail
 * (.planner-rail-body, overflow-y:auto) and the profile popover
 * (.planner-profile-popover, overflow-y:auto) — so the list was clipped by
 * that scroll box (and trapped under its stacking context) instead of
 * opening in full over the bars below it.
 */
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useDismissOnOutside } from '../../shell/use-dismiss-on-outside'
import { rankCourseMatches } from '../../../../shared/search/course-name-match'
import { useLocale } from '../../locale/LocaleProvider'
import { courseDisplayName, courseNameEn } from '../../../lib/course-names'

export interface PickerCourse {
  id: string
  nameHe: string | null
}

export interface PickerListPosition {
  left: number
  width: number
  top?: number
  bottom?: number
  maxHeight: number
}

const LIST_GAP = 4
const VIEWPORT_MARGIN = 8
/** Same ceiling the inline list had: min(14rem, 40dvh). */
const LIST_MAX_HEIGHT = 224
/** Below this much room under the input, prefer opening upward. */
const LIST_MIN_BELOW = 160

/**
 * Fixed-position placement for the portalled list, in physical (left/width)
 * coordinates so RTL needs no special casing: the list lines up with the
 * input's own box, clamped inside the viewport, and flips above the input
 * when there is not enough room below it (input low in the profile popover,
 * or the phone keyboard shrinking the visible height).
 */
export function pickerListPosition(
  rect: { left: number; right: number; top: number; bottom: number; width: number },
  viewportWidth: number,
  viewportHeight: number,
  // Visible slice of the layout viewport (visualViewport under the mobile
  // keyboard); fixed top/bottom stay in layout-viewport coordinates.
  visible: { top: number; height: number } = { top: 0, height: viewportHeight },
): PickerListPosition {
  const width = Math.max(0, Math.min(rect.width, viewportWidth - VIEWPORT_MARGIN * 2))
  const left = Math.min(
    Math.max(rect.left, VIEWPORT_MARGIN),
    Math.max(VIEWPORT_MARGIN, viewportWidth - VIEWPORT_MARGIN - width),
  )
  const desired = Math.min(LIST_MAX_HEIGHT, visible.height * 0.4)
  const spaceBelow = visible.top + visible.height - rect.bottom - LIST_GAP - VIEWPORT_MARGIN
  const spaceAbove = rect.top - visible.top - LIST_GAP - VIEWPORT_MARGIN
  if (spaceBelow >= Math.min(desired, LIST_MIN_BELOW) || spaceBelow >= spaceAbove) {
    return { left, width, top: rect.bottom + LIST_GAP, maxHeight: Math.max(0, Math.min(desired, spaceBelow)) }
  }
  return {
    left,
    width,
    bottom: viewportHeight - rect.top + LIST_GAP,
    maxHeight: Math.max(0, Math.min(desired, spaceAbove)),
  }
}

export default function CourseNamePicker({
  label,
  inputName,
  placeholder,
  courses,
  selectedIds,
  onChange,
}: {
  label: string
  inputName: string
  placeholder?: string
  courses: PickerCourse[]
  selectedIds: string[]
  onChange: (ids: string[]) => void
}) {
  const { t, dir, locale } = useLocale()
  const [q, setQ] = useState('')
  const [dismissed, setDismissed] = useState(false)
  const [listPosition, setListPosition] = useState<PickerListPosition | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const dismiss = useCallback(() => setDismissed(true), [])

  const matches = useMemo(() => {
    if (!q.trim()) return []
    const pool = courses.filter((c) => !selectedIds.includes(c.id))
    return rankCourseMatches(q, pool, (c) => `${c.nameHe ?? ''} ${courseNameEn(c.id) ?? ''}`, (c) => c.id).slice(0, 8)
  }, [q, courses, selectedIds])

  const open = !dismissed && matches.length > 0
  // The suggestion list floats over the next control (e.g. Save); a tap
  // elsewhere or Escape must close it instead of being blocked by it. The
  // list itself is portalled out, so it is passed as a second "inside" ref.
  const insideRefs = useMemo(() => [rootRef, listRef], [])
  useDismissOnOutside(open, insideRefs, dismiss)

  // Measure the input and keep the fixed list glued to it while any ancestor
  // (rail/profile scroll box, page) scrolls, the window resizes, or the
  // mobile keyboard changes the visual viewport.
  useLayoutEffect(() => {
    if (!open) {
      setListPosition(null)
      return
    }
    const measure = () => {
      const anchor = rootRef.current
      if (!anchor) return
      const vv = window.visualViewport
      setListPosition(
        pickerListPosition(
          anchor.getBoundingClientRect(),
          window.innerWidth,
          window.innerHeight,
          vv ? { top: vv.offsetTop, height: vv.height } : undefined,
        ),
      )
    }
    measure()
    window.addEventListener('scroll', measure, true)
    window.addEventListener('resize', measure)
    window.visualViewport?.addEventListener('resize', measure)
    window.visualViewport?.addEventListener('scroll', measure)
    return () => {
      window.removeEventListener('scroll', measure, true)
      window.removeEventListener('resize', measure)
      window.visualViewport?.removeEventListener('resize', measure)
      window.visualViewport?.removeEventListener('scroll', measure)
    }
  }, [open])

  const nameOf = (id: string) => { const c = courses.find((x) => x.id === id); return c ? courseDisplayName({ id, name: c.nameHe ?? id }, locale) : id }
  const add = (id: string) => { onChange([...new Set([...selectedIds, id])]); setQ('') }
  const remove = (id: string) => onChange(selectedIds.filter((x) => x !== id))

  return (
    <div className="flex flex-col gap-1 text-xs text-[var(--text-muted)]" dir={dir}>
      {label}
      <div ref={rootRef} className="relative">
        <input
          name={inputName}
          aria-label={label}
          value={q}
          onChange={(e) => { setQ(e.target.value); setDismissed(false) }}
          placeholder={placeholder ?? t('הקלידו שם קורס…', 'Type a course name…')}
          className="w-full rounded-lg border border-[var(--border)] bg-transparent px-3 py-2 text-sm text-[var(--text)]"
        />
        {open && listPosition && createPortal(
          <ul
            ref={listRef}
            role="listbox"
            aria-label={t(`${label} — הצעות`, `${label} — suggestions`)}
            dir={dir}
            style={{
              position: 'fixed',
              left: listPosition.left,
              width: listPosition.width,
              top: listPosition.top,
              bottom: listPosition.bottom,
              maxHeight: listPosition.maxHeight,
              // Above the rail (--z-rail) and the profile popover
              // (--z-profile) this picker lives in; below modals/tour.
              zIndex: 'var(--z-picker)',
            }}
            className="overflow-y-auto overscroll-contain rounded-lg border border-[var(--border)] bg-[var(--bg)] shadow-lg"
          >
            {matches.map((m) => (
              <li key={m.item.id} role="option" aria-selected="false">
                <button
                  type="button"
                  onClick={() => add(m.item.id)}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2 text-start text-sm hover:bg-[var(--surface-hover,rgba(0,0,0,0.05))]"
                >
                  <span className="truncate text-[var(--text)]">{courseDisplayName({ id: m.item.id, name: m.item.nameHe ?? m.item.id }, locale)}</span>
                  <span dir="ltr" className="shrink-0 font-mono text-[11px] text-[var(--text-muted)]">{m.item.id}</span>
                </button>
              </li>
            ))}
          </ul>,
          document.body,
        )}
      </div>
      {selectedIds.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-1.5">
          {selectedIds.map((id) => (
            <span key={id} className="inline-flex items-center gap-1 rounded-full border border-[var(--border)] px-2 py-0.5 text-xs text-[var(--text)]">
              {nameOf(id)}
              <button type="button" aria-label={t(`הסר ${nameOf(id)}`, `Remove ${nameOf(id)}`)} onClick={() => remove(id)} className="text-[var(--text-muted)] hover:text-[var(--text)]">×</button>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
