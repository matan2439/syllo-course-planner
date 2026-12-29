import { courseDisplayName, courseNameEn } from './course-names'
import { filterRepository } from './repository-filters'
import type { RepositoryVM } from './repository'

describe('course English names', () => {
  test('official IMS name exists for Introduction to Control', () => {
    expect(courseNameEn('0542-3243')).toMatch(/Control/)
  })

  test('Hebrew stays default, English shows name_en', () => {
    const course = { id: '0542-3243', name: 'מבוא לבקרה' }
    expect(courseDisplayName(course, 'he')).toBe('מבוא לבקרה')
    expect(courseDisplayName(course, 'en')).toMatch(/Control/)
  })

  test('unknown translation falls back to neutral code', () => {
    expect(courseDisplayName({ id: '9999-9999', name: 'קורס' }, 'en')).toBe('Course 9999-9999')
  })

  test('catalog search matches English and Hebrew names', () => {
    const repo: RepositoryVM = {
      totalCourses: 1,
      categories: [{
        id: 'core', title: 'ליבה',
        courses: [{
          id: '0542-3243', name: 'מבוא לבקרה', nameEn: courseNameEn('0542-3243'),
          weeklyHours: 5.5, offered: ['A'], difficulty: null, syllabusUrl: null,
        }],
      }],
    }
    expect(filterRepository(repo, 'control')[0].courses).toHaveLength(1)
    expect(filterRepository(repo, 'בקרה')[0].courses).toHaveLength(1)
  })
})
