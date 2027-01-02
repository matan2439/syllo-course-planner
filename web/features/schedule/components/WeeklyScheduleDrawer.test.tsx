import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import WeeklyScheduleDrawer from './WeeklyScheduleDrawer'
import { semesterWindowSlots } from '../../../lib/planner/semester-window'
import type { ScheduleGroupsResponse, CourseSearchResponse } from '../../../../shared/planner/schedule'

const DESTINATIONS = [
  { id: 'year_3_semester_a', label: 'שנה ג׳ — סמסטר א׳' },
  { id: 'year_3_semester_b', label: 'שנה ג׳ — סמסטר ב׳' },
]

const SEMESTER_COURSES = [
  { semesterId: 'year_3_semester_a', courseIds: ['0542-2400', '0512-4266'] },
  { semesterId: 'year_3_semester_b', courseIds: [] },
]

function groupsResponse(overrides: Partial<ScheduleGroupsResponse> = {}): ScheduleGroupsResponse {
  return {
    semester: 1,
    source: 'bidit',
    fetchedAt: '2026-09-10T00:00:00.000Z',
    courses: [
      {
        courseId: '0542-2400', nameHe: 'תכן מכני (1)', cYear: 2026, found: true, incompleteData: false,
        groups: [{
          groupId: '01', havura: 'A', kind: 'ראשית', teachingMode: 'שיעור ותרגיל',
          lecturer: null, room: null,
          slots: [{ day: 'א', start: '10:00', end: '12:00' }],
        }],
      },
      {
        courseId: '0512-4266', nameHe: 'אבטחה ובטיחות', cYear: 2026, found: true, incompleteData: false,
        groups: [{
          groupId: '01', havura: 'A', kind: 'ראשית', teachingMode: 'שיעור',
          lecturer: null, room: null,
          slots: [{ day: 'א', start: '11:00', end: '13:00' }],
        }],
      },
    ],
    ...overrides,
  }
}

function renderDrawer(overrides: Partial<Parameters<typeof WeeklyScheduleDrawer>[0]> = {}) {
  const fetchScheduleGroupsFn = jest.fn().mockResolvedValue(groupsResponse())
  const fetchCourseSearchFn = jest.fn().mockResolvedValue({ results: [], source: 'bidit', fetchedAt: 't' } as CourseSearchResponse)
  const utils = render(
    <WeeklyScheduleDrawer
      programId="mechanical_engineering_2027"
      semesterDestinations={DESTINATIONS}
      semesterCourses={SEMESTER_COURSES}
      fetchScheduleGroupsFn={fetchScheduleGroupsFn}
      fetchCourseSearchFn={fetchCourseSearchFn}
      {...overrides}
    />,
  )
  return { ...utils, fetchScheduleGroupsFn, fetchCourseSearchFn }
}

beforeEach(() => window.localStorage.clear())

test('busy times block a new alternative but preserve fixed selected meetings with a warning', async () => {
  renderDrawer({ initialState: { termMapping: {}, selections: {}, freeDays: [], busyTimes: [
    { id: 'work1', day: 'א', start: '10:00', end: '13:00', label: 'עבודה', semesterId: 'year_3_semester_a' },
  ] } })
  expect(await screen.findByRole('gridcell', { name: /תכן מכני \(1\)/ })).toBeInTheDocument()
  expect(await screen.findByText(/קבוצות שנבחרו חופפות לשעות/)).toBeInTheDocument()
})

test('fetches and lists groups for the active tab’s board-synced courses automatically', async () => {
  const { fetchScheduleGroupsFn } = renderDrawer()
  await waitFor(() => expect(fetchScheduleGroupsFn).toHaveBeenCalledWith(
    expect.arrayContaining(['0542-2400', '0512-4266']), 1,
  ))
  expect((await screen.findAllByText('תכן מכני (1)')).length).toBeGreaterThan(0)
  expect((await screen.findAllByText('אבטחה ובטיחות')).length).toBeGreaterThan(0)
})

test('renders the only available course group on the grid automatically', async () => {
  renderDrawer()
  expect(await screen.findByRole('gridcell', { name: /תכן מכני \(1\)/ })).toBeInTheDocument()
})

test('offers a compact group choice only when a course has real alternatives', async () => {
  const fetchScheduleGroupsFn = jest.fn().mockResolvedValue(groupsResponse({
    courses: [{
      ...groupsResponse().courses[0],
      groups: [
        { ...groupsResponse().courses[0].groups[0], groupId: '01', havura: '1', kind: 'משנית', teachingMode: 'תרגיל' },
        { ...groupsResponse().courses[0].groups[0], groupId: '02', havura: '2', kind: 'משנית', teachingMode: 'תרגיל', slots: [{ day: 'ב', start: '12:00', end: '14:00' }] },
      ],
    }],
  }))
  renderDrawer({ fetchScheduleGroupsFn })

  expect(await screen.findByRole('radio', { name: /תכן מכני \(1\).*קבוצה 1/ })).toBeInTheDocument()
  expect(screen.getByRole('radio', { name: /תכן מכני \(1\).*קבוצה 2/ })).toBeInTheDocument()
  expect(screen.queryByRole('gridcell', { name: /תכן מכני \(1\)/ })).toBeNull()
})

test('a course bid-it has no record for shows a missing-data badge, not an empty conflict-free list', async () => {
  const fetchScheduleGroupsFn = jest.fn().mockResolvedValue(groupsResponse({
    courses: [
      { courseId: '0542-2400', nameHe: null, cYear: null, found: false, incompleteData: false, groups: [] },
      groupsResponse().courses[1],
    ],
  }))
  renderDrawer({ fetchScheduleGroupsFn })
  expect(await screen.findByText(/לחלק מהקורסים אין עדיין נתוני שעות/)).toBeInTheDocument()
})

test('switching to a tab with no board-synced courses clears the list without a wasted fetch', async () => {
  const { fetchScheduleGroupsFn } = renderDrawer()
  await waitFor(() => expect(fetchScheduleGroupsFn).toHaveBeenCalledTimes(1))
  expect(fetchScheduleGroupsFn).toHaveBeenLastCalledWith(
    expect.arrayContaining(['0542-2400', '0512-4266']), 1,
  )
  expect((await screen.findAllByText('תכן מכני (1)')).length).toBeGreaterThan(0)

  fireEvent.click(screen.getByRole('tab', { name: 'שנה ג׳ — סמסטר ב׳' }))
  await waitFor(() => expect(screen.queryAllByText('תכן מכני (1)')).toHaveLength(0))
  // year_3_semester_b has no board-synced courses and nothing was searched in — no call needed.
  expect(fetchScheduleGroupsFn).toHaveBeenCalledTimes(1)
})

test('shows a bid-it provenance line with the fetch time', async () => {
  renderDrawer()
  expect(await screen.findByText(/מקור: bid-it \(לא רשמי\)/)).toBeInTheDocument()
})

test('warns when bid-it returned data for a different year than the mapped term', async () => {
  const fetchScheduleGroupsFn = jest.fn().mockResolvedValue(groupsResponse({
    courses: [
      { ...groupsResponse().courses[0], cYear: 2099 },
      groupsResponse().courses[1],
    ],
  }))
  renderDrawer({ fetchScheduleGroupsFn })
  expect(await screen.findByText(/2099/)).toBeInTheDocument()
})

test('a failed search shows an explanatory message instead of failing silently', async () => {
  const fetchCourseSearchFn = jest.fn().mockRejectedValue(new Error('network down'))
  renderDrawer({ fetchCourseSearchFn })

  fireEvent.change(screen.getByPlaceholderText('חיפוש קורס להוספה לצפייה'), { target: { value: 'תכן' } })
  fireEvent.click(screen.getByRole('button', { name: 'חפש' }))

  expect(await screen.findByText(/החיפוש נכשל/)).toBeInTheDocument()
})

test('a failed schedule-groups fetch shows an error instead of silently rendering an empty list', async () => {
  const fetchScheduleGroupsFn = jest.fn().mockRejectedValue(new Error('network down'))
  renderDrawer({ fetchScheduleGroupsFn })

  expect(await screen.findByText(/טעינת נתוני השעות נכשלה/)).toBeInTheDocument()
})

test('a stale alternative choice that newly conflicts after refetch is removed, not silently kept', async () => {
  let call = 0
  const fetchScheduleGroupsFn = jest.fn().mockImplementation(async () => {
    call += 1
    const primary = (courseId: string, nameHe: string, groupId: string, day: string, start: string, end: string) => ({
      courseId, nameHe, cYear: 2026, found: true, incompleteData: false,
      groups: [
        { groupId, havura: '1', kind: 'ראשית', teachingMode: 'שיעור', lecturer: null, room: null, slots: [{ day, start, end }] },
        { groupId: '02', havura: '2', kind: 'ראשית', teachingMode: 'שיעור', lecturer: null, room: null, slots: [{ day: 'ה', start: '14:00', end: '16:00' }] },
      ],
    })
    if (call === 1) {
      // first load: the two courses do NOT overlap
      return groupsResponse({
        courses: [
          primary('0542-2400', 'תכן מכני (1)', '01', 'א', '10:00', '12:00'),
          primary('0512-4266', 'אבטחה ובטיחות', '01', 'ב', '11:00', '13:00'),
        ],
      })
    }
    // second load (after adding an extra course triggers a refetch): now they DO overlap
    return groupsResponse({
      courses: [
        primary('0542-2400', 'תכן מכני (1)', '01', 'א', '10:00', '12:00'),
        primary('0512-4266', 'אבטחה ובטיחות', '01', 'א', '11:00', '13:00'),
      ],
    })
  })
  const fetchCourseSearchFn = jest.fn().mockResolvedValue({
    results: [{ courseId: '9999-9999', nameHe: 'קורס נוסף' }],
    source: 'bidit',
    fetchedAt: 't',
  } as CourseSearchResponse)
  renderDrawer({ fetchScheduleGroupsFn, fetchCourseSearchFn })

  const first = await screen.findByRole('radio', { name: /תכן מכני \(1\).*קבוצה 1.*א.*10:00[–-]12:00/ })
  fireEvent.click(first)
  const second = await screen.findByRole('radio', { name: /אבטחה ובטיחות.*קבוצה 1.*ב.*11:00[–-]13:00/ })
  fireEvent.click(second)
  expect(first).toBeChecked()
  expect(second).toBeChecked()

  // Trigger a refetch WITHOUT changing the term (which would change the
  // selection-storage key and hide the existing selections regardless of
  // conflict logic). Adding an extra course via search changes the
  // candidate-course-ids key and forces a refetch while keeping the term
  // — and therefore the stored selection keys — stable.
  fireEvent.change(screen.getByPlaceholderText('חיפוש קורס להוספה לצפייה'), { target: { value: 'נוסף' } })
  fireEvent.click(screen.getByRole('button', { name: 'חפש' }))
  const addButton = await screen.findByRole('button', { name: /הוסף קורס נוסף/ })
  fireEvent.click(addButton)

  await waitFor(() => expect(fetchScheduleGroupsFn).toHaveBeenCalledTimes(2))
  // Deterministic outcome: the earlier course in scheduleData.courses
  // ('תכן מכני (1)', index 0) survives the revalidation, and the later one
  // ('אבטחה ובטיחות', index 1) is dropped — per the documented tie-break.
  await waitFor(() => {
    expect(screen.getByRole('radio', { name: /תכן מכני \(1\).*קבוצה 1/ })).toBeChecked()
    expect(screen.getByRole('radio', { name: /אבטחה ובטיחות.*קבוצה 1/ })).not.toBeChecked()
  })
  expect(
    await screen.findByText(/הבחירה ב'אבטחה ובטיחות' הוסרה כי היא חופפת ל'תכן מכני/),
  ).toBeInTheDocument()
})

const FOUR_DESTINATIONS = semesterWindowSlots('late')

test('shows a tab for every board semester, Year 4 included, with no year/semester picker', async () => {
  renderDrawer({ semesterDestinations: FOUR_DESTINATIONS })
  expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(FOUR_DESTINATIONS.map((d) => d.label))
  expect(screen.queryByLabelText('שנת לימודים')).toBeNull()
  expect(screen.queryByRole('combobox', { name: 'סמסטר' })).toBeNull()
  expect(await screen.findByText(/מקור: bid-it/)).toBeInTheDocument()
})

test('a Year 4 tab selects that semester and renders its courses', async () => {
  jest.useFakeTimers({ advanceTimers: true, now: new Date('2026-09-28') })
  try {
    const { fetchScheduleGroupsFn } = renderDrawer({
      semesterDestinations: FOUR_DESTINATIONS,
      semesterCourses: [...SEMESTER_COURSES, { semesterId: 'year_4_semester_a', courseIds: ['0542-2400'] }],
    })
    fireEvent.click(screen.getByRole('tab', { name: 'שנה ד׳ — סמסטר א׳' }))
    expect(screen.getByRole('tab', { name: 'שנה ד׳ — סמסטר א׳' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tab', { name: 'שנה ג׳ — סמסטר א׳' })).toHaveAttribute('aria-selected', 'false')
    await waitFor(() => expect(fetchScheduleGroupsFn).toHaveBeenLastCalledWith(['0542-2400'], 1))
    expect(await screen.findByRole('gridcell', { name: /תכן מכני \(1\)/ })).toBeInTheDocument()
  } finally {
    jest.useRealTimers()
  }
})

test('the early-degree window shows Year 1/2 tabs and a Year 2 tab renders its courses', async () => {
  const early = semesterWindowSlots('early')
  const { fetchScheduleGroupsFn } = renderDrawer({
    semesterDestinations: early,
    semesterCourses: [{ semesterId: 'year_2_semester_a', courseIds: ['0542-2400'] }],
  })
  expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
    'שנה א׳ — סמסטר א׳', 'שנה א׳ — סמסטר ב׳', 'שנה ב׳ — סמסטר א׳', 'שנה ב׳ — סמסטר ב׳',
  ])
  expect(screen.getByRole('tab', { name: 'שנה א׳ — סמסטר א׳' })).toHaveAttribute('aria-selected', 'true')
  fireEvent.click(screen.getByRole('tab', { name: 'שנה ב׳ — סמסטר א׳' }))
  await waitFor(() => expect(fetchScheduleGroupsFn).toHaveBeenLastCalledWith(['0542-2400'], expect.any(Number)))
  expect(await screen.findByRole('gridcell', { name: /תכן מכני \(1\)/ })).toBeInTheDocument()
})

test('when the year changes the window, an out-of-window selection moves to a valid tab; a valid one stays', () => {
  const { rerender, fetchScheduleGroupsFn, fetchCourseSearchFn } = renderDrawer({ semesterDestinations: semesterWindowSlots('late') })
  fireEvent.click(screen.getByRole('tab', { name: 'שנה ג׳ — סמסטר ב׳' }))
  const props = { programId: 'mechanical_engineering_2027', semesterCourses: [], fetchScheduleGroupsFn, fetchCourseSearchFn }
  // Year 3 → Year 1: the Year 3 selection is no longer offered.
  rerender(<WeeklyScheduleDrawer {...props} semesterDestinations={semesterWindowSlots('early')} currentDegreeYear={1} />)
  expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
    'שנה א׳ — סמסטר א׳', 'שנה א׳ — סמסטר ב׳', 'שנה ב׳ — סמסטר א׳', 'שנה ב׳ — סמסטר ב׳',
  ])
  expect(screen.getByRole('tab', { name: 'שנה א׳ — סמסטר ב׳' })).toHaveAttribute('aria-selected', 'true')
  fireEvent.click(screen.getByRole('tab', { name: 'שנה ב׳ — סמסטר א׳' }))
  // Year 1 → Year 2: same window, the selection is kept.
  rerender(<WeeklyScheduleDrawer {...props} semesterDestinations={semesterWindowSlots('early')} currentDegreeYear={2} />)
  expect(screen.getByRole('tab', { name: 'שנה ב׳ — סמסטר א׳' })).toHaveAttribute('aria-selected', 'true')
  expect(screen.getAllByRole('tab', { selected: true })).toHaveLength(1)
})

test('picks the most convenient groups, honors free days, and lists them for bidding', async () => {
  const lecture = (groupId: string, day: string, start: string, end: string) => ({
    groupId, havura: groupId, kind: 'ראשית', teachingMode: 'שיעור', lecturer: null, room: null,
    slots: [{ day, start, end }],
  })
  const fetchScheduleGroupsFn = jest.fn().mockResolvedValue(groupsResponse({
    courses: [
      { ...groupsResponse().courses[0], groups: [lecture('01', 'ב', '10:00', '12:00'), lecture('02', 'א', '12:00', '14:00')] },
      { ...groupsResponse().courses[1], groups: [lecture('01', 'א', '10:00', '12:00')] },
    ],
  }))
  renderDrawer({ fetchScheduleGroupsFn })

  fireEvent.click(await screen.findByRole('button', { name: 'בחירת הקבוצות הטובות ביותר' }))
  expect(await screen.findByText(/1 ימים בקמפוס/)).toBeInTheDocument()
  const bidding = screen.getByRole('region', { name: 'רשימה לבידינג' })
  expect(bidding).toHaveTextContent('0542-2400')
  expect(bidding).toHaveTextContent('02')

  // Sunday free: only Monday's lecture of the first course is left, the second course blocks it.
  fireEvent.click(screen.getByRole('button', { name: 'א׳' }))
  fireEvent.click(screen.getByRole('button', { name: 'חישוב מחדש בלי הבחירות שלי' }))
  expect(await screen.findByText(/לא ניתן לפנות את הימים שבחרתם בגלל: אבטחה ובטיחות/)).toBeInTheDocument()
  expect(JSON.parse(window.localStorage.getItem('tau_weekly_schedule:mechanical_engineering_2027')!).freeDays).toEqual(['א'])
})

test('same havura/time options expose distinct source group IDs and rooms without changing selected or export identity', async () => {
  const group = { groupId: '07', havura: 'E', kind: 'משנית', teachingMode: 'מעבדה',
    lecturer: "פרופ' יורם קוזק", room: 'הנדסת תוכנה 008',
    slots: [{ day: 'א', start: '12:00', end: '14:00' }] }
  const onBiddingTimetableChange = jest.fn()
  const fetchScheduleGroupsFn = jest.fn().mockResolvedValue(groupsResponse({
    courses: [{
      courseId: '0542-1510', nameHe: 'גרפיקה הנדסית', cYear: 2026, found: true, incompleteData: false,
      groups: [
        group,
        { ...group, groupId: '11', room: 'הנדסת תוכנה 010' },
        // Synthetic multi-meeting option, to exercise complete meeting labels.
        { ...group, groupId: '13', slots: [...group.slots, { day: 'ג', start: '08:00', end: '10:00' }] },
      ],
    }],
  }))
  renderDrawer({ fetchScheduleGroupsFn, onBiddingTimetableChange,
    semesterCourses: [{ semesterId: DESTINATIONS[0].id, courseIds: ['0542-1510'] }] })
  const first = await screen.findByRole('radio', { name: /קבוצה E.*07.*008.*12:00–14:00/ })
  const second = screen.getByRole('radio', { name: /קבוצה E.*11.*010.*12:00–14:00/ })
  expect(screen.getByRole('radio', { name: /קבוצה E.*13.*12:00–14:00.*08:00–10:00/ })).toBeInTheDocument()
  fireEvent.click(first)
  await waitFor(() => expect(onBiddingTimetableChange).toHaveBeenLastCalledWith(expect.objectContaining({
    rows: [expect.objectContaining({ courseId: '0542-1510', groupId: '07', group: 'E' })],
  })))
  expect(first).toBeChecked()
  const bidding = screen.getByRole('region', { name: 'רשימה לבידינג' })
  expect(bidding).toHaveTextContent('E · מס׳ מקור 07')
  fireEvent.click(second)
  await waitFor(() => expect(onBiddingTimetableChange).toHaveBeenLastCalledWith(expect.objectContaining({
    rows: [expect.objectContaining({ courseId: '0542-1510', groupId: '11', group: 'E' })],
  })))
  expect(second).toBeChecked()
  expect(first).not.toBeChecked()
  expect(bidding).toHaveTextContent('E · מס׳ מקור 11')
  expect(bidding).not.toHaveTextContent('E · מס׳ מקור 07')
  const descriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  const writeText = jest.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  try {
    fireEvent.click(screen.getByRole('button', { name: 'העתק' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('0542-1510 גרפיקה הנדסית · מעבדה · קבוצה E · א 12:00–14:00'))
    expect(await screen.findByRole('button', { name: 'הועתק' })).toBeInTheDocument()
  } finally {
    if (descriptor) Object.defineProperty(navigator, 'clipboard', descriptor)
    else Reflect.deleteProperty(navigator, 'clipboard')
  }
})

test('weekly bidding table labels the source placeholder without changing raw copy', async () => {
  const group = { ...groupsResponse().courses[0].groups[0], slots: [{ day: '---', start: '---', end: '---' }] }
  const fetchScheduleGroupsFn = jest.fn().mockResolvedValue(groupsResponse({ courses: [{ ...groupsResponse().courses[0], groups: [group] }] }))
  renderDrawer({ fetchScheduleGroupsFn })
  const bidding = await screen.findByRole('region', { name: 'רשימה לבידינג' })
  expect(bidding).toHaveTextContent('A · מס׳ מקור 01')
  expect(bidding).toHaveTextContent('אין שעת מפגש במקור')
  const descriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  const writeText = jest.fn().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  try {
    fireEvent.click(screen.getByRole('button', { name: 'העתק' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('0542-2400 תכן מכני (1) · שיעור ותרגיל · קבוצה A · --- ---–---'))
    expect(await screen.findByRole('button', { name: 'הועתק' })).toBeInTheDocument()
  } finally {
    if (descriptor) Object.defineProperty(navigator, 'clipboard', descriptor)
    else Reflect.deleteProperty(navigator, 'clipboard')
  }
})

test('official dates reach the bidding view even when the separate bid-it lookup fails', async () => {
  const fetchScheduleGroupsFn = jest.fn().mockRejectedValue(new Error('offline'))
  const onOfficialExamViewChange = jest.fn()
  const fetchOfficialExamDatesFn = jest.fn().mockImplementation(async (_program, term, ids: string[]) => ({
    institution: 'tau', ...term, checkedAt: '2026-12-31T08:00:00Z',
    courses: ids.map((courseId, index) => ({
      courseId, sourceUrl: 'https://ims.tau.ac.il/tal/kr/search_l.aspx', status: 'published',
      exams: [{ courseId, groupIds: ['01'], kind: 'a', date: index ? '2027-02-08' : '2027-02-07',
        start: index ? '09:00' : '14:00', sourceUrls: ['https://ims.tau.ac.il/tal/kr/Bhina_L.aspx'] }],
    })),
  }))
  renderDrawer({ fetchScheduleGroupsFn, fetchOfficialExamDatesFn, onOfficialExamViewChange })
  expect(await screen.findByText(/טעינת נתוני השעות נכשלה/)).toBeInTheDocument()
  expect(await screen.findByText('19 שעות בין זמני ההתחלה')).toBeInTheDocument()
  await waitFor(() => expect(onOfficialExamViewChange).toHaveBeenLastCalledWith(expect.objectContaining({
    status: 'ready', semesterId: DESTINATIONS[0].id,
    data: expect.objectContaining({ courses: expect.arrayContaining([
      expect.objectContaining({ courseId: '0542-2400' }),
      expect.objectContaining({ courseId: '0512-4266' }),
    ]) }),
  })))
  expect(fetchOfficialExamDatesFn).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('tab',{name: DESTINATIONS[1].label}))
  await waitFor(()=>expect(onOfficialExamViewChange).toHaveBeenLastCalledWith(expect.objectContaining({
    status:'empty',semesterId:DESTINATIONS[1].id,data:null,
  })))
  expect(screen.queryByText('19 שעות בין זמני ההתחלה')).toBeNull()
  expect(fetchOfficialExamDatesFn).toHaveBeenCalledTimes(1)
})
