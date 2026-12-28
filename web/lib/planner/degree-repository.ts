import type { RepoCategoryVM, RepoCourseVM, RepositoryVM } from '../repository'

/** Discover choices across both year windows without broadening the board's
 * placement universe. Shared courses use the active window's evidence and
 * allowed semesters, even when displayed in a companion-only category. */
export function mergeDegreeRepositories(active: RepositoryVM, companion: RepositoryVM): RepositoryVM {
  const activeById = new Map(active.categories.flatMap(category => category.courses).map(course => [course.id, course]))
  const categories = new Map<string, RepoCategoryVM>()
  for (const repo of [active, companion]) {
    for (const category of repo.categories) {
      let target = categories.get(category.id)
      if (!target) {
        target = { id: category.id, title: category.title, courses: [] }
        categories.set(category.id, target)
      }
      const ids = new Set(target.courses.map(course => course.id))
      for (const course of category.courses) {
        if (ids.has(course.id)) continue
        target.courses.push(activeById.get(course.id) ?? course)
        ids.add(course.id)
      }
    }
  }
  // General electives shouldn't obscure the discipline's own tracks.
  const rows = [...categories.values()]
  const ordered = [...rows.filter(c => c.id !== 'shaar_ruach'), ...rows.filter(c => c.id === 'shaar_ruach')]
  return { categories: ordered, totalCourses: new Set(ordered.flatMap(c => c.courses.map(course => course.id))).size }
}

/** The same exact placement check for the card UI and the workspace's add
 * handler. Unknown offering semesters do not authorize a placement. */
export function allowedRepositoryDestinations<T extends { id: string; added?: boolean }>(
  course: RepoCourseVM, destinations: readonly T[],
): T[] {
  if (course.allowedSemesterIds) {
    const terms = new Set(course.allowedSemesterIds.map(id => id.slice(-2)))
    return destinations.filter(({ id, added }) => course.allowedSemesterIds!.includes(id) || (!!added && terms.has(id.slice(-2))))
  }
  const offered = new Set(course.offered.map(value => value.toLowerCase()))
  return destinations.filter(({ id }) => offered.has(id.toLowerCase()) || offered.has(id.toLowerCase().endsWith('_a') ? 'a' : 'b'))
}
