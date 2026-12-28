import { readFileSync } from 'node:fs';
/**
 * Adapter contract: metadata.program_repository_courses from the board JSON
 * → grouped view model for the Next-native read-only repository surface.
 * Pure presentation mapping; no selection/eligibility logic.
 */
import { adaptRepository, offeringStatus, prerequisiteDetailsFromCatalog } from './repository';

const rawBoard = {
  semesters: [],
  metadata: {
    program_repository_courses: [
      {
        course_id: '0542-4120',
        name_he: 'מבוא לאווירודינמיקה',
        weekly_hours: 4,
        category_id: 'fluids',
        program_category_name_he: 'קורסי ליבה — זורמים',
        offered_semesters: ['A'],
        difficulty_level: 'medium',
        syllabus_url: 'https://example.test/syllabus',
        is_mandatory: false,
      },
      {
        course_id: '0542-4460',
        name_he: 'קורס התמחות כלשהו',
        weekly_hours: null,
        category_id: 'other_specialization',
        program_category_name_he: 'קורסי התמחות / בחירה נוספים',
        offered_semesters: ['A', 'B'],
        difficulty_level: null,
        syllabus_url: null,
        is_mandatory: false,
      },
      {
        course_id: '0542-4123',
        name_he: 'זרימה צמיגה',
        weekly_hours: 4,
        category_id: 'fluids',
        program_category_name_he: 'קורסי ליבה — זורמים',
        offered_semesters: ['B'],
        difficulty_level: 'medium',
        syllabus_url: null,
        is_mandatory: false,
      },
    ],
  },
};

test('groups courses by category preserving first-appearance order', () => {
  const repo = adaptRepository(rawBoard);
  expect(repo.categories.map((c) => c.id)).toEqual([
    'fluids',
    'other_specialization',
  ]);
  expect(repo.categories[0].title).toBe('קורסי ליבה — זורמים');
  expect(repo.categories[0].courses.map((c) => c.id)).toEqual([
    '0542-4120',
    '0542-4123',
  ]);
  expect(repo.totalCourses).toBe(3);
});

test('maps repository course essentials including semester availability', () => {
  const [c1, c2] = [
    adaptRepository(rawBoard).categories[0].courses[0],
    adaptRepository(rawBoard).categories[1].courses[0],
  ];
  expect(c1).toMatchObject({
    id: '0542-4120',
    name: 'מבוא לאווירודינמיקה',
    weeklyHours: 4,
    offered: ['A'],
    difficulty: 'medium',
    syllabusUrl: 'https://example.test/syllabus',
  });
  expect(c2).toMatchObject({
    id: '0542-4460',
    weeklyHours: null,
    offered: ['A', 'B'],
    syllabusUrl: null,
  });
});

test('null name_he never reaches the view model (real data has such rows)', () => {
  // e.g. 0542-4124 / 0542-4191 ship name_he: null — a null name crashed
  // the search filter in the browser.
  const repo = adaptRepository({
    semesters: [],
    metadata: {
      program_repository_courses: [
        {
          course_id: '0542-4124',
          name_he: null,
          weekly_hours: null,
          category_id: 'fluids',
          program_category_name_he: 'קורסי ליבה — זורמים',
          offered_semesters: null,
          difficulty_level: null,
          syllabus_url: null,
        },
      ],
    },
  });
  const course = repo.categories[0].courses[0];
  expect(typeof course.name).toBe('string');
  expect(course.name.length).toBeGreaterThan(0);
});

test('missing repository metadata yields an empty view model', () => {
  const repo = adaptRepository({ semesters: [] });
  expect(repo.categories).toEqual([]);
  expect(repo.totalCourses).toBe(0);
});

test('normalizes official assessment text and board grade evidence without inventing missing numbers', () => {
  const repo = adaptRepository({ semesters: [], metadata: { program_repository_courses: [
    { ...rawBoard.metadata.program_repository_courses[0], assessment_text_raw: 'בחינה סופית ייתכנו מטלות נוספות',
      grade_signal: { average_grade: 81.5, num_students_total: 120, years_available: [2023, 2024], source_name: 'Arazim', source_url: 'https://example.test/grades' } },
    { ...rawBoard.metadata.program_repository_courses[1], syllabus_assessment_he: 'עבודת בית ייתכנו מטלות נוספות',
      grade_signal: { average_grade: null, num_students_total: 0 } },
  ] } })
  expect(repo.categories[0].courses[0]).toMatchObject({
    assessment: { kind: 'exam', text: 'בחינה סופית ייתכנו מטלות נוספות' },
    gradeSummary: { mean: 81.5, students: 120, terms: null, years: [2023, 2024], sources: [{ label: 'Arazim', url: 'https://example.test/grades' }] },
  })
  expect(repo.categories[1].courses[0]).toMatchObject({ assessment: { kind: 'assignment' }, gradeSummary: null })
})

test('explicit no-exam assessment does not get classified as an exam', () => {
  const repo = adaptRepository({ semesters: [], metadata: { program_repository_courses: [
    { ...rawBoard.metadata.program_repository_courses[0], assessment_text_raw: 'ללא בחינה, פרויקט מסכם' },
    { ...rawBoard.metadata.program_repository_courses[1], assessment_text_raw: null },
  ] } })
  expect(repo.categories[0].courses[0]).toMatchObject({ assessment: { kind: 'project' } })
  expect(repo.categories[1].courses[0]).toMatchObject({ assessment: { kind: 'unknown' } })
})

test('שער רוח placeholder is flagged as such and its assessment stays unknown for filtering', () => {
  const repo = adaptRepository({ semesters: [], metadata: { program_repository_courses: [
    { course_id: 'shaar_ruach_placeholder_1', name_he: 'קורס שער רוח — טרם נבחר (מציין מקום 1)',
      weekly_hours: 2, category_id: 'shaar_ruach', program_category_name_he: 'קורסי שער רוח',
      offered_semesters: ['A', 'B'], difficulty_level: null, syllabus_url: null,
      is_placeholder: true, syllabus_assessment_he: null },
    { course_id: '0609-1003', name_he: 'קורס עם עבודה', weekly_hours: 2, category_id: 'shaar_ruach',
      program_category_name_he: 'קורסי שער רוח', offered_semesters: ['A'], difficulty_level: null,
      syllabus_url: null, syllabus_assessment_he: 'עבודת בית ייתכנו מטלות נוספות' },
  ] } })
  const [placeholder, paper] = repo.categories[0].courses
  expect(placeholder).toMatchObject({ isPlaceholder: true, assessment: { kind: 'unknown' } })
  expect(paper.isPlaceholder).toBeUndefined()
  expect(paper.assessment?.kind).toBe('assignment')
})

test('carries credits and verified prerequisites (with OR label) into the repository VM', () => {
  const details = prerequisiteDetailsFromCatalog({
    '0542-4123': {
      status: 'verified',
      expression: { all: [{ course: '0542-2500' }, { any: [{ course: '0542-3620' }, { course: '0542-2600' }] }] },
      course_names: { '0542-2500': 'מכניקת הזורמים (1)', '0542-3620': 'מעבר חום', '0542-2600': 'תרמודינמיקה (1)' },
    },
    '0542-4120': { status: 'verified_none', expression: null },
    '0542-4460': { status: 'none_listed', expression: null },
  })
  const repo = adaptRepository({ semesters: [], metadata: { program_repository_courses: [
    { ...rawBoard.metadata.program_repository_courses[2], credits: 4 },
    { ...rawBoard.metadata.program_repository_courses[0], credits: 3.5 },
    { ...rawBoard.metadata.program_repository_courses[1] },
  ] } }, {}, details)
  const byId = Object.fromEntries(repo.categories.flatMap((c) => c.courses).map((c) => [c.id, c]))
  expect(byId['0542-4123']).toMatchObject({ credits: 4, prerequisiteStatus: 'verified' })
  expect(byId['0542-4123'].prerequisites).toEqual([
    { id: '0542-2500', name: 'מכניקת הזורמים (1)', nameEn: 'Fluid Mechanics (1)' },
    { id: '0542-3620', name: 'מעבר חום', nameEn: 'Heat Transfer' },
    { id: '0542-2600', name: 'תרמודינמיקה (1)', nameEn: 'Thermodynamics (1)' },
  ])
  expect(byId['0542-4123'].prerequisitesLabel).toBe('מכניקת הזורמים (1) וגם (מעבר חום או תרמודינמיקה (1))')
  // The AND/OR structure survives into the VM so eligibility checks keep the OR.
  expect(byId['0542-4123'].prerequisiteExpression).toEqual({ all: [
    { course: { id: '0542-2500', name: 'מכניקת הזורמים (1)', nameEn: 'Fluid Mechanics (1)' } },
    { any: [
      { course: { id: '0542-3620', name: 'מעבר חום', nameEn: 'Heat Transfer' } },
      { course: { id: '0542-2600', name: 'תרמודינמיקה (1)', nameEn: 'Thermodynamics (1)' } },
    ] },
  ] })
  expect(byId['0542-4120']).toMatchObject({ credits: 3.5, prerequisiteStatus: 'verified_none', prerequisites: [] })
  // none_listed is NOT verified-none: the UI must not claim "אין דרישות קדם".
  expect(byId['0542-4460']).toMatchObject({ credits: null, prerequisiteStatus: 'unknown', prerequisites: [] })
})

test('a course in several EE tracks is listed under each track, not only its primary category', () => {
  // Real EE board: declared track membership (program_requirements_categories)
  // is multi-track, while each repository row carries one primary category_id.
  // Grouping by the primary alone showed ml_ai 4/10 and vlsi 3/7.
  const eeBoard = require('../../data/boards/electrical_engineering_2027.json');
  const repo = adaptRepository(eeBoard);
  const counts = Object.fromEntries(repo.categories.map((c) => [c.id, c.courses.length]));
  expect(counts).toMatchObject({
    communications: 12, signal_processing: 11, computer_systems: 12,
    control_autonomous: 6, energy_renewables: 9, optics_photonics: 9,
    devices_nanoelectronics: 8, electromagnetics_radiation: 5,
    bioelectronics: 7, electronic_materials: 6, quantum: 5,
    multidisciplinary: 5, vlsi: 7, ml_ai: 10,
    advanced_labs: 15, hardware_exposure_elective: 1, shaar_ruach: 88,
  });
  // Every declared member is present, and totalCourses stays the unique count.
  const declared = eeBoard.metadata.program_requirements_categories.categories;
  for (const category of declared) {
    const shown = repo.categories.find((c) => c.id === category.category_id);
    expect(shown?.courses.map((c) => c.id).sort()).toEqual([...category.course_ids].sort());
  }
  expect(repo.totalCourses).toBe(eeBoard.metadata.program_repository_courses.length);
});

test('offered_in_year survives the adapter and distinguishes not-offered from unknown', () => {
  // 0542-4226 shape in the real ME board: offered_semesters [] with
  // offered_in_year false (officially not offered in 2026). A null/missing
  // flag is unknown and must never be presented as not offered.
  const repo = adaptRepository({ semesters: [], metadata: { program_repository_courses: [
    { course_id: '0542-4226', name_he: 'יישומי אלמנטים סופיים בתעשייה', weekly_hours: 3,
      category_id: 'other_specialization', program_category_name_he: 'קורסי התמחות / בחירה נוספים',
      offered_semesters: [], offered_in_year: false, difficulty_level: null, syllabus_url: null },
    { course_id: '0542-4999', name_he: 'קורס ללא נתון הצעה', weekly_hours: 2,
      category_id: 'other_specialization', program_category_name_he: 'קורסי התמחות / בחירה נוספים',
      offered_semesters: null, offered_in_year: null, difficulty_level: null, syllabus_url: null },
    { course_id: '0542-4120', name_he: 'מבוא לאווירודינמיקה', weekly_hours: 4,
      category_id: 'fluids', program_category_name_he: 'קורסי ליבה — זורמים',
      offered_semesters: ['A'], offered_in_year: true, difficulty_level: null, syllabus_url: null },
  ] } });
  const byId = Object.fromEntries(repo.categories.flatMap((c) => c.courses).map((c) => [c.id, c]));
  expect(byId['0542-4226'].offeredInYear).toBe(false);
  expect(offeringStatus(byId['0542-4226'])).toBe('not_offered_this_year');
  expect(byId['0542-4999'].offeredInYear).toBeNull();
  expect(offeringStatus(byId['0542-4999'])).toBe('unknown');
  expect(offeringStatus(byId['0542-4120'])).toBe('offered');
  // Offered in year but no semester data is still unknown, not invented.
  expect(offeringStatus({ offered: [], offeredInYear: true })).toBe('unknown');
});

test('actual hidden variant displays overlapping membership views without duplicating course identity or catalog count',()=>{
 const raw=JSON.parse(readFileSync('../tests/fixtures/ee_entrepreneurship_membership_review.json','utf8'));
 const repo=adaptRepository(raw);
 expect(repo.totalCourses).toBe(102);
 expect(repo.categories.every(c=>c.membershipViewOnly)).toBe(true);
 const occurrences=repo.categories.flatMap(c=>c.courses);
 const unique=new Map<string,typeof occurrences>();
 for(const c of occurrences) unique.set(c.id,[...(unique.get(c.id)??[]),c]);
 expect(unique.size).toBe(102);
 expect([...unique.values()].filter(v=>v.length>1)).toHaveLength(27);
 for(const v of unique.values()) expect(v.every(c=>c===v[0])).toBe(true);
 expect(adaptRepository(rawBoard).categories.every(c=>!c.membershipViewOnly)).toBe(true);
});
