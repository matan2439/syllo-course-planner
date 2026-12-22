import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import CourseNamePicker, { pickerListPosition } from './CourseNamePicker'

const COURSES = [
  { id: '0366-1105', nameHe: 'חדו״א 1' },
  { id: '0366-1106', nameHe: 'חדו״א 2' },
  { id: '0366-1118', nameHe: 'אלגברה לינארית' },
]

function Harness() {
  const [selected, setSelected] = useState<string[]>([])
  return (
    // Mirrors the planner rail / profile popover: a scrolling ancestor that
    // used to clip the absolutely-positioned suggestion list.
    <div data-testid="scroll-rail" style={{ overflowY: 'auto', maxHeight: 120 }}>
      <CourseNamePicker
        label="קורסים שחשוב לי לשלב"
        inputName="wanted-course-search"
        courses={COURSES}
        selectedIds={selected}
        onChange={setSelected}
      />
    </div>
  )
}

function stubAnchorRect(rect: Partial<DOMRect>) {
  const input = screen.getByLabelText('קורסים שחשוב לי לשלב')
  const anchor = input.parentElement as HTMLElement
  anchor.getBoundingClientRect = () =>
    ({ left: 16, right: 374, top: 100, bottom: 140, width: 358, height: 40, x: 16, y: 100, toJSON: () => ({}), ...rect }) as DOMRect
  return input
}

test('suggestion list portals out of the scrolling rail/profile container, fixed and fully placed', () => {
  render(<Harness />)
  const input = stubAnchorRect({})
  fireEvent.change(input, { target: { value: 'חדו' } })

  const list = screen.getByRole('listbox')
  // Not clipped by the scroll container: rendered at body level instead.
  expect(screen.getByTestId('scroll-rail')).not.toContainElement(list)
  expect(list.parentElement).toBe(document.body)
  expect(list.style.position).toBe('fixed')
  expect(list.style.left).toBe('16px')
  expect(list.style.width).toBe('358px')
  expect(list.style.top).toBe('144px')
  expect(list.getAttribute('dir')).toBe('rtl')
})

test('option stays clickable through the portal and selects the course', () => {
  render(<Harness />)
  const input = stubAnchorRect({})
  fireEvent.change(input, { target: { value: 'חדו' } })

  const option = screen.getByRole('button', { name: /חדו״א 1/ })
  // pointerdown on the portalled list must not dismiss it before the click.
  fireEvent.pointerDown(option)
  expect(screen.getByRole('listbox')).toBeInTheDocument()
  fireEvent.click(option)
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  expect(screen.getByText('חדו״א 1')).toBeInTheDocument() // chip
})

test('closes on outside pointerdown and on Escape', () => {
  render(<Harness />)
  const input = stubAnchorRect({})
  fireEvent.change(input, { target: { value: 'חדו' } })
  fireEvent.pointerDown(document.body)
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument()

  fireEvent.change(input, { target: { value: 'חדו״' } })
  expect(screen.getByRole('listbox')).toBeInTheDocument()
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
})

test('pickerListPosition clamps to a 390px phone viewport and flips above near the bottom', () => {
  // Input low in the profile popover on a 390x700 phone: no room below,
  // so the list opens upward with its full height instead of being cut.
  const flipped = pickerListPosition(
    { left: 16, right: 374, top: 620, bottom: 660, width: 358 },
    390,
    700,
  )
  expect(flipped.top).toBeUndefined()
  expect(flipped.bottom).toBe(84)
  expect(flipped.maxHeight).toBe(224)
  expect(flipped.left).toBe(16)
  expect(flipped.width).toBe(358)

  // Anchor wider than / shifted past the viewport edge is clamped inside.
  const clamped = pickerListPosition(
    { left: 300, right: 700, top: 100, bottom: 140, width: 400 },
    390,
    700,
  )
  expect(clamped.width).toBe(374)
  expect(clamped.left).toBe(8)
  expect(clamped.top).toBe(144)
  expect(clamped.maxHeight).toBe(224)

  // Short viewport (mobile keyboard): height follows the visible space.
  const squeezed = pickerListPosition(
    { left: 16, right: 374, top: 100, bottom: 140, width: 358 },
    390,
    300,
  )
  expect(squeezed.top).toBe(144)
  expect(squeezed.maxHeight).toBe(120)
})
