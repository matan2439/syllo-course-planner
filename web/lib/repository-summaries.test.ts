import type { GradeSourceConfig } from '../../api/ai/course_insights/config'
import { summarizeRepositorySnapshots as summarize } from './repository-summaries'
const source: GradeSourceConfig = { id: 'tauplus', kind: 'tauplus_butterknife', label_he: 'TAU+', url: 'https://example.test/api', attribution_url: 'https://example.test/grades', enabled: true, ttl_seconds: 1, timeout_ms: 1 }

test('batch snapshot summaries share detail aggregation rules and retain sample, source and snapshot context', () => {
  const summaries = summarize(['0542-4120', '0542-9999'], [{ source, snapshot: {
    generated_at: '2026-09-27T00:00:00Z', courses: { '05424120': [
      { avgGrade: 75, year: 2025, semester: 1, group: 1, dueIn: 1, totalStudents: 30 },
      { avgGrade: 85, year: 2025, semester: 1, group: 2, dueIn: 1, totalStudents: 30 },
      // Another source's copy must not inflate student counts.
    ] },
  } }, { source: { ...source, id: 'copy' }, snapshot: {
    generated_at: '2026-09-28T00:00:00Z', courses: { '05424120': [{ avgGrade: 99, year: 2025, semester: 1, group: 1, dueIn: 1, totalStudents: 100 }] },
  } }], { recentTerms: 4, passingGrade: 60 })
  expect(summaries['0542-4120']).toEqual({ mean: 80, students: 60, terms: 1, years: [2025], sources: [{ label: 'TAU+', url: 'https://example.test/grades', snapshotAt: '2026-09-27T00:00:00Z' }] })
  expect(summaries['0542-9999']).toBeNull()
})

test('UI repository includes שער רוח placeholders a student can add by hand', async () => {
  const { adaptRepositoryWithSummaries } = await import('./repository-summaries')
  const repo = await adaptRepositoryWithSummaries({
    semesters: [{ semester_id: 'year_1_semester_a' }, { semester_id: 'year_1_semester_b' }],
    metadata: {
      program_repository_courses: [
        { course_id: '0609-1003', name_he: 'קורס שער רוח אמיתי', weekly_hours: 2,
          category_id: 'shaar_ruach', program_category_name_he: 'קורסי שער רוח',
          offered_semesters: ['A'], difficulty_level: null, syllabus_url: null },
      ],
      program_requirements_categories: { categories: [
        { category_id: 'shaar_ruach', name_he: 'קורסי שער רוח', min_courses: 3, course_ids: ['0609-1003'] },
      ] },
    },
  } as never)
  const courses = repo.categories.flatMap((c) => c.courses)
  const placeholders = courses.filter((c) => c.isPlaceholder)
  expect(placeholders).toHaveLength(3)
  expect(placeholders[0].name).toContain('מציין מקום')
  // Placeholders lead the category so students find them without scrolling.
  expect(repo.categories[0].courses[0].isPlaceholder).toBe(true)
})
