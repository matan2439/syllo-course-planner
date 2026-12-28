import { INSTITUTIONS, DEFAULT_INSTITUTION_ID, type Institution } from '../../shared/institutions'

/** Active institutions come from the same configuration as backend planning rules. */
export interface UniversityVM {
  id: string
  nameHe: string
  nameEn: string
  /** Path under /public; replace the file with the university's official logo when licensed. */
  logo?: string
}

export function universityView(institutions: readonly Institution[]): UniversityVM[] {
  return institutions.filter(i => i.active).map(({ id, nameHe, nameEn, logo }) => ({ id, nameHe, nameEn, logo }))
}
export const UNIVERSITIES: readonly UniversityVM[] = universityView(INSTITUTIONS)

export const DEFAULT_UNIVERSITY_ID = DEFAULT_INSTITUTION_ID

export function getUniversity(id: string | undefined): UniversityVM {
  return UNIVERSITIES.find((university) => university.id === id) ?? UNIVERSITIES.find((u) => u.id === DEFAULT_UNIVERSITY_ID)!
}

/** Explicit unknown or inactive institutions are not silently replaced. */
export function resolveUniversity(id: string | undefined): UniversityVM | null {
  return UNIVERSITIES.find(u => u.id === (id ?? DEFAULT_UNIVERSITY_ID)) ?? null
}

/** Case- and niqqud-insensitive match on either name. */
export function searchUniversities(query: string, list: readonly UniversityVM[] = UNIVERSITIES): UniversityVM[] {
  const norm = (text: string) => text.normalize('NFKD').replace(/[֑-ׇ]/g, '').toLowerCase().trim()
  const q = norm(query)
  return q ? list.filter((u) => norm(u.nameHe).includes(q) || norm(u.nameEn).includes(q)) : [...list]
}
