import { render, screen } from '@testing-library/react';
import WeeklyScheduleGrid, { blockLanes, type GridBlock } from './WeeklyScheduleGrid';

const BLOCKS: GridBlock[] = [
  {
    key: '0542-2400:01:0',
    courseId: '0542-2400',
    courseName: 'תכן מכני (1)',
    groupId: '01',
    kind: 'ראשית',
    slot: { day: 'א', start: '10:00', end: '12:00' },
  },
];

test('renders a day header per day and a labeled block per slot', () => {
  render(<WeeklyScheduleGrid blocks={BLOCKS} />);
  expect(screen.getByRole('grid', { name: 'מערכת שעות שבועית' })).toBeInTheDocument();
  ['א', 'ב', 'ג', 'ד', 'ה', 'ו'].forEach((day) => {
    expect(screen.getByText(day)).toBeInTheDocument();
  });
  expect(
    screen.getByRole('gridcell', { name: 'תכן מכני (1), ראשית, יום א, 10:00-12:00' }),
  ).toBeInTheDocument();
});

test('a block for a day outside א-ו is skipped rather than crashing', () => {
  const bad: GridBlock[] = [{ ...BLOCKS[0], key: 'bad', slot: { day: 'שבת', start: '10:00', end: '12:00' } }];
  render(<WeeklyScheduleGrid blocks={bad} />);
  expect(screen.queryByRole('gridcell')).toBeNull();
});

test('renders nothing extra with an empty block list', () => {
  render(<WeeklyScheduleGrid blocks={[]} />);
  expect(screen.queryByRole('gridcell')).toBeNull();
});

test('renders a fully bordered 6-day x 14-hour cell grid, not just floating labels', () => {
  const { container } = render(<WeeklyScheduleGrid blocks={[]} />);
  const cells = container.querySelectorAll('.weekly-grid-cell');
  expect(cells.length).toBe(6 * 14);
});

test('each course gets its own accent, shared by all of its blocks', () => {
  const blocks: GridBlock[] = [
    BLOCKS[0],
    { ...BLOCKS[0], key: 'same-course', slot: { day: 'ג', start: '10:00', end: '12:00' } },
    { ...BLOCKS[0], key: 'other', courseId: '0512-4266', courseName: 'תורת המכונות', slot: { day: 'ב', start: '08:00', end: '10:00' } },
  ];
  render(<WeeklyScheduleGrid blocks={blocks} />);
  const accent = (el: HTMLElement) => el.style.getPropertyValue('--block-accent');
  const [a, b, c] = screen.getAllByRole('gridcell');
  expect(accent(a)).not.toBe('');
  expect(accent(a)).toBe(accent(b));
  expect(accent(c)).not.toBe(accent(a));
});


test('overlapping blocks on a day split the column into lanes instead of hiding each other', () => {
  const blocks: GridBlock[] = [
    { ...BLOCKS[0], key: 'a', slot: { day: 'א', start: '10:00', end: '12:00' } },
    { ...BLOCKS[0], key: 'b', courseId: 'other', slot: { day: 'א', start: '11:00', end: '13:00' } },
    // Back-to-back with the first block (and another day): no overlap, full width.
    { ...BLOCKS[0], key: 'c', courseId: 'third', slot: { day: 'ב', start: '12:00', end: '14:00' } },
    { ...BLOCKS[0], key: 'd', courseId: 'fourth', slot: { day: 'א', start: '13:00', end: '14:00' } },
  ];
  const lanes = blockLanes(blocks);
  expect(lanes.get('a')).toEqual({ lane: 0, lanes: 2 });
  expect(lanes.get('b')).toEqual({ lane: 1, lanes: 2 });
  expect(lanes.get('c')).toEqual({ lane: 0, lanes: 1 });
  expect(lanes.get('d')).toEqual({ lane: 0, lanes: 1 });
});

test('a chain of overlaps shares one lane count; disjoint ends reuse the first lane', () => {
  const blocks: GridBlock[] = [
    { ...BLOCKS[0], key: 'a', slot: { day: 'א', start: '08:00', end: '10:00' } },
    { ...BLOCKS[0], key: 'b', courseId: 'other', slot: { day: 'א', start: '09:00', end: '11:00' } },
    { ...BLOCKS[0], key: 'c', courseId: 'third', slot: { day: 'א', start: '10:00', end: '12:00' } },
    { ...BLOCKS[0], key: 'd', courseId: 'fourth', slot: { day: 'א', start: '09:30', end: '10:30' } },
  ];
  const lanes = blockLanes(blocks);
  expect(lanes.get('a')).toEqual({ lane: 0, lanes: 3 });
  expect(lanes.get('b')).toEqual({ lane: 1, lanes: 3 });
  expect(lanes.get('d')).toEqual({ lane: 2, lanes: 3 });
  // Starts exactly when 'a' ends, so it reuses lane 0 within the same cluster.
  expect(lanes.get('c')).toEqual({ lane: 0, lanes: 3 });
});
