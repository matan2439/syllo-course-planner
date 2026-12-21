/**
 * Adapter contract: metadata.program_repository_courses from the board JSON
 * → grouped view model for the Next-native read-only repository surface.
 * Pure presentation mapping; no selection/eligibility logic.
 */
import { adaptRepository } from './repository';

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
