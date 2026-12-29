import { recordedContextLinesHe, unknownHistoryNoticeHe } from '../../api/ai/context_transparency'

const known = (completed: string[]) => ({
  completed: completed.map((course_id) => ({ course_id })),
  completed_knowledge: { status: 'known', provenance: 'explicit_user' },
})

test('a silent save becomes a receipt: completed courses and the credit jump are named', () => {
  const lines = recordedContextLinesHe(
    { personalStatus: { completed: [] }, preferences: {}, planContext: {} },
    {
      personalStatus: known(['0542-2400', '0542-2500']),
      preferences: {},
      planContext: { total_hours_progress: { known_completed_hours: 8 } },
    },
  )
  expect(lines).toEqual([
    'נרשם: השלמת 0542-2400, 0542-2500',
    expect.stringContaining('זיכוי השעות מקורסים שהושלמו עודכן ל־8 שעות'),
  ])
})

test('many completed courses are counted, not listed; removals are named too', () => {
  const many = Array.from({ length: 24 }, (_, i) => `0509-${1000 + i}`)
  expect(recordedContextLinesHe(
    { personalStatus: known([]) },
    { personalStatus: known(many) },
  )).toEqual(['נרשם: השלמת 24 קורסים'])
  expect(recordedContextLinesHe(
    { personalStatus: known(['0542-2400']) },
    { personalStatus: known([]) },
  )).toEqual(['נרשם: בוטל רישום ההשלמה של 0542-2400'])
})

test('confirming an unchanged list, or an explicit "none", is still receipted', () => {
  expect(recordedContextLinesHe(
    { personalStatus: { completed: [{ course_id: '0542-2400' }] } },
    { personalStatus: known(['0542-2400']) },
  )).toEqual(['נרשם: רשימת הקורסים שהושלמו אושרה (1 קורסים)'])
  expect(recordedContextLinesHe(
    { personalStatus: { completed: [] } },
    { personalStatus: known([]) },
  )).toEqual(['נרשם: לא הושלמו קורסים עד כה'])
})

test('preference changes are named by effect; internal bookkeeping never shows', () => {
  const lines = recordedContextLinesHe(
    { preferences: { max_weekly_hours: 22, __excluded_courses_asked: 1 } },
    {
      preferences: {
        max_weekly_hours: 18,
        wanted_course_ids: ['0542-2400'],
        disallowed_course_ids: [],
        focus_areas: ['mechanical_design', 'strength_analysis'],
        free_days: ['ו'],
        __excluded_courses_asked: 2,
        __intake_direction_answered: true,
        __planner_distribution_policy: 'balanced',
      },
    },
  )
  expect(lines).toEqual(expect.arrayContaining([
    'נרשם: העדפה לכלול את 0542-2400',
    'נרשם: לא צוינו קורסים להימנע מהם',
    'נרשם: מגבלת עומס של עד 18 שעות שבועיות',
    'נרשם: תחומי עניין — תכן מכני, אנליזות חוזק',
    'נרשם: ימים פנויים — ו',
    'נרשם: העדפה לפיזור מאוזן של העומס בין הסמסטרים',
  ]))
  expect(lines.join(' ')).not.toContain('__')
})

test('planning-profile saves (priorities, directions, market) are receipted', () => {
  const lines = recordedContextLinesHe(
    { profile: { objectives: [{ id: 'grade_average', weight: 0.5 }], directions: [], market_preference: null } },
    {
      profile: {
        objectives: [{ id: 'grade_average', weight: 0.8 }],
        directions: [{ label_he: 'תכן ואנליזות חוזק' }],
        market_preference: 'open_jobs',
      },
    },
  )
  expect(lines).toEqual([
    'נרשם: משקל ״ממוצע ציונים״ בתכנון עודכן ל־80%',
    'נרשם: כיוון התמחות — תכן ואנליזות חוזק',
    'נרשם: שיקול שוק העבודה — משרות פתוחות',
  ])
})

test('no user-meaningful change means no receipts', () => {
  const snapshot = {
    personalStatus: known(['0542-2400']),
    preferences: { max_weekly_hours: 20, __excluded_courses_asked: 1 },
    planContext: { total_hours_progress: { known_completed_hours: 4 } },
    profile: { objectives: [{ id: 'grade_average', weight: 0.5 }] },
  }
  expect(recordedContextLinesHe(snapshot, {
    ...snapshot,
    preferences: { max_weekly_hours: 20, __excluded_courses_asked: 2 },
  })).toEqual([])
})

test('unknown history is disclosed with its assumption and what could change', () => {
  const notice = unknownHistoryNoticeHe({ completed: [] })
  expect(notice).toContain('היסטוריית הקורסים שהושלמו עדיין לא ידועה')
  expect(notice).toContain('התכנון מניח שלא הושלמו קורסים')
  expect(notice).toContain('ייתכן שישתנו סך שעות התואר, בדיקת תנאי הקדם והקורסים שיוצעו')
})

test('partial history (some recorded, completeness unknown) is disclosed as partial', () => {
  const notice = unknownHistoryNoticeHe({ completed: [{ course_id: '0542-2400' }, { course_id: '0542-2500' }] })
  expect(notice).toContain('ידועה רק חלקית (2 קורסים רשומים כמושלמים')
  expect(notice).toContain('התכנון מניח שאין קורסים מושלמים נוספים מעבר לרשומים')
})

test('known history — including an explicit "none" — gets no notice', () => {
  expect(unknownHistoryNoticeHe(known(['0542-2400']))).toBeUndefined()
  expect(unknownHistoryNoticeHe(known([]))).toBeUndefined()
  // A 'known' claim without recognized provenance is not knowledge.
  expect(unknownHistoryNoticeHe({
    completed: [], completed_knowledge: { status: 'known', provenance: 'guessed' },
  })).toContain('לא ידועה')
})

test('English receipts preserve facts and clearly identify original specialization text', () => {
  const lines = recordedContextLinesHe({}, {
    personalStatus: known(['0542-2400']),
    preferences: { max_weekly_hours: 18, free_days: ['ו'], focus_areas: ['mechanical_design'] },
    profile: { directions: [{ label_he: 'תכן מכני' }] },
  }, 'en')
  expect(lines).toEqual(expect.arrayContaining([
    'Recorded: Completed 0542-2400',
    'Recorded: Weekly limit of 18 hours',
    'Recorded: Free days — Friday',
    'Recorded: Interests — Mechanical design',
    'Recorded: Specialization direction — Original: תכן מכני',
  ]))
  expect(unknownHistoryNoticeHe({ completed: [{ course_id: '0542-2400' }] }, 'en')).toContain('only partly known (1 courses recorded as completed')
  expect(unknownHistoryNoticeHe(known([]), 'en')).toBeUndefined()
})
