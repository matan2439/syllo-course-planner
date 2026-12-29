/**
 * English course names, keyed by course id.
 *
 * Source of truth: data/official/course_names_en.json — official TAU IMS
 * English names where the registrar publishes one, otherwise a translation
 * by the accepted English academic equivalent (never word-for-word).
 * Hebrew stays the default everywhere; English mode shows name_en and
 * uses the course code when no English name is recorded.
 */
import courseNamesEn from '../../data/official/course_names_en.json'

type CourseNameEnEntry = { name_en: string; source: 'official_ims' | 'translated' }

const NAMES = courseNamesEn as Record<string, CourseNameEnEntry>

export function courseNameEn(courseId: string): string | null {
  return NAMES[courseId]?.name_en ?? null
}

/** Display name for a course in the active locale. */
export function courseDisplayName(
  course: { id?: string; name: string; nameEn?: string | null },
  locale: 'he' | 'en',
): string {
  if (locale !== 'en') return course.name
  return course.nameEn?.trim() || (course.id ? courseNameEn(course.id) : null) || (/[^\u0590-\u05ff]/.test(course.name) && !/[\u0590-\u05ff]/.test(course.name) ? course.name : course.id ? `Course ${course.id}` : 'Course')
}
