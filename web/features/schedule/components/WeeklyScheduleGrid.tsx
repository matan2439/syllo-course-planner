'use client'

import type { CSSProperties } from 'react'
import type { TimeSlot } from '../../../../shared/planner/schedule'
import { useLocale } from '../../locale/LocaleProvider'
import { weekDayLabel, teachingLabel } from '../../locale/schedule-labels'

const DAYS = ['א', 'ב', 'ג', 'ד', 'ה', 'ו'] as const
const HOURS = Array.from({ length: 14 }, (_, i) => 8 + i) // 08:00..21:00
const ROW_HEIGHT = 48 // px per hour
const GUTTER_WIDTH = '4rem'
const GRID_TEMPLATE_COLUMNS = `${GUTTER_WIDTH} repeat(6, minmax(6rem, 1fr))`
const CELL_BORDER = '1px solid var(--border)'

export interface GridBlock {
  key: string
  courseId: string
  courseName: string
  groupId: string
  kind: string
  slot: TimeSlot
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

/**
 * Side-by-side lanes for blocks that overlap in time on the same day, so a
 * clash shows both courses instead of one hiding the other. Blocks are
 * grouped into overlap clusters (a chain A–B–C where A and C are disjoint
 * still shares one lane count, keeping widths stable down the cluster);
 * inside a cluster each block takes the first lane free at its start.
 * Back-to-back blocks (end == start) do not overlap.
 */
export function blockLanes(blocks: readonly GridBlock[]): Map<string, { lane: number; lanes: number }> {
  const result = new Map<string, { lane: number; lanes: number }>()
  for (const day of DAYS) {
    const dayBlocks = blocks
      .filter((block) => block.slot.day === day)
      .sort((a, b) => toMinutes(a.slot.start) - toMinutes(b.slot.start)
        || toMinutes(a.slot.end) - toMinutes(b.slot.end)
        || a.key.localeCompare(b.key))
    let cluster: GridBlock[] = []
    let clusterEnd = -Infinity
    const flush = () => {
      const laneEnds: number[] = []
      const assigned = cluster.map((block) => {
        const start = toMinutes(block.slot.start)
        let lane = laneEnds.findIndex((end) => end <= start)
        if (lane === -1) { lane = laneEnds.length; laneEnds.push(0) }
        laneEnds[lane] = Math.max(toMinutes(block.slot.end), start)
        return { key: block.key, lane }
      })
      for (const { key, lane } of assigned) result.set(key, { lane, lanes: laneEnds.length })
      cluster = []
      clusterEnd = -Infinity
    }
    for (const block of dayBlocks) {
      if (cluster.length > 0 && toMinutes(block.slot.start) >= clusterEnd) flush()
      cluster.push(block)
      clusterEnd = Math.max(clusterEnd, toMinutes(block.slot.end))
    }
    flush()
  }
  return result
}

/** One distinct accent per course, evenly spaced around the hue wheel from the brand purple. */
function courseAccents(blocks: readonly GridBlock[]): Map<string, string> {
  const ids = [...new Set(blocks.map((block) => block.courseId))]
  return new Map(ids.map((id, i) => [id, `oklch(0.7 0.15 ${265 + (i * 360) / ids.length})`]))
}

export default function WeeklyScheduleGrid({ blocks }: { blocks: GridBlock[] }) {
  const { locale, dir, t } = useLocale()
  const gridStartMinutes = HOURS[0] * 60
  const accents = courseAccents(blocks)
  const lanes = blockLanes(blocks)

  return (
    <div className="weekly-grid-wrapper overflow-x-auto" dir={dir}>
      <div
        className="weekly-grid-layout"
        style={{ minWidth: `calc(${GUTTER_WIDTH} + 6 * 6rem)`, border: CELL_BORDER, borderRadius: '0.5rem', overflow: 'hidden' }}
      >
        {/* Day-of-week header row. */}
        <div className="grid" style={{ gridTemplateColumns: GRID_TEMPLATE_COLUMNS }}>
          <div aria-hidden="true" style={{ borderBottom: CELL_BORDER, background: 'var(--surface)' }} />
          {DAYS.map((day, i) => (
            <div
              key={day}
              className="text-center text-sm font-semibold py-1.5"
              style={{
                borderBottom: CELL_BORDER,
                borderInlineStart: i > 0 ? CELL_BORDER : 'none',
                background: 'var(--surface)',
              }}
            >
              {weekDayLabel(day, locale)}
            </div>
          ))}
        </div>

        {/* Hour × day body: an hour-label gutter plus a fully bordered 6x14 cell grid, with blocks overlaid absolutely on top. */}
        <div
          role="grid"
          aria-label={t('מערכת שעות שבועית', 'Weekly timetable')}
          className="weekly-grid-hours relative grid"
          style={{
            gridTemplateColumns: GRID_TEMPLATE_COLUMNS,
            gridTemplateRows: `repeat(${HOURS.length}, ${ROW_HEIGHT}px)`,
          }}
        >
          {HOURS.map((hour, i) => (
            <div
              key={`hour-${hour}`}
              aria-hidden="true"
              className="flex items-start justify-center pt-1 text-xs text-[var(--text-muted)]"
              style={{
                gridColumn: 1,
                gridRow: i + 1,
                borderBottom: CELL_BORDER,
              }}
            >
              {`${hour}:00`}
            </div>
          ))}

          {HOURS.map((hour, hourIndex) =>
            DAYS.map((day, dayIndex) => (
              <div
                key={`cell-${day}-${hour}`}
                aria-hidden="true"
                className="weekly-grid-cell"
                style={{
                  gridColumn: dayIndex + 2,
                  gridRow: hourIndex + 1,
                  borderBottom: CELL_BORDER,
                  borderInlineStart: dayIndex > 0 ? CELL_BORDER : 'none',
                }}
              />
            )),
          )}

          {blocks.map((block) => {
            const dayIndex = DAYS.indexOf(block.slot.day as (typeof DAYS)[number])
            if (dayIndex === -1) return null
            const top = ((toMinutes(block.slot.start) - gridStartMinutes) / 60) * ROW_HEIGHT
            const height = Math.max(
              ((toMinutes(block.slot.end) - toMinutes(block.slot.start)) / 60) * ROW_HEIGHT,
              16,
            )
            const { lane, lanes: laneCount } = lanes.get(block.key) ?? { lane: 0, lanes: 1 }
            return (
              <div
                key={block.key}
                role="gridcell"
                aria-label={t(`${block.courseName}, ${block.kind}, יום ${block.slot.day}, ${block.slot.start}-${block.slot.end}`, `${block.courseName}, ${teachingLabel(block.kind, 'en')}, ${weekDayLabel(block.slot.day, 'en')}, ${block.slot.start}-${block.slot.end}`)}
                className="weekly-grid-block absolute rounded px-1 text-xs overflow-hidden"
                style={{
                  '--block-accent': accents.get(block.courseId),
                  top: `${top}px`,
                  height: `${height}px`,
                  insetInlineStart: `calc(${GUTTER_WIDTH} + (${dayIndex} + ${lane} / ${laneCount}) * (100% - ${GUTTER_WIDTH}) / 6)`,
                  width: `calc((100% - ${GUTTER_WIDTH}) / ${6 * laneCount})`,
                } as CSSProperties}
              >
                <div className="font-semibold truncate">{block.courseName}</div>
                <div className="truncate">{teachingLabel(block.kind, locale)} · <bdi dir="ltr">{block.slot.start}–{block.slot.end}</bdi></div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
