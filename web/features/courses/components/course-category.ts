import { getInstitution, DEFAULT_INSTITUTION_ID } from '../../../../shared/institutions'
import type { CSSProperties } from 'react'
/**
 * Visual category accents deliberately mirror the program category ids from
 * the board contract. Unknown categories remain visually neutral rather than
 * being guessed from a course name.
 */
/** The program's general-studies (שער רוח) requirement category, as the board contract names it. */
export const GATEWAY_CATEGORY_ID = getInstitution(DEFAULT_INSTITUTION_ID)?.generalRequirement?.categoryId ?? 'shaar_ruach'

const CATEGORY_ACCENT_CLASS: Readonly<Record<string, string>> = {
  fluids: 'card-cat-fluids',
  solids: 'card-cat-solids',
  systems: 'card-cat-systems',
  advanced_labs: 'card-cat-labs',
  other_specialization: 'card-cat-other_specialization',
  [GATEWAY_CATEGORY_ID]: 'card-cat-shaar_ruach',
}

const TRACK_ACCENTS: Readonly<Record<string, string>> = {
  communications: '#2563eb',
  signal_processing: '#0891b2',
  computer_systems: '#4338ca',
  control_autonomous: '#0f766e',
  energy_renewables: '#65a30d',
  optics_photonics: '#db2777',
  devices_nanoelectronics: '#9333ea',
  electromagnetics_radiation: '#c2410c',
  bioelectronics: '#059669',
  electronic_materials: '#a16207',
  quantum: '#7e22ce',
  multidisciplinary: '#64748b',
  vlsi: '#b91c1c',
  ml_ai: '#be185d',
  hardware_exposure_elective: '#0284c7',
}

export function categoryAccentClass(categoryId: string | null | undefined): string {
  if (!categoryId) return ''
  return CATEGORY_ACCENT_CLASS[categoryId] ?? (Object.hasOwn(TRACK_ACCENTS, categoryId) ? 'card-cat-track' : '')
}

export function categoryAccentStyle(categoryId: string | null | undefined): CSSProperties | undefined {
  if (categoryId && Object.hasOwn(TRACK_ACCENTS, categoryId)) {
    return { '--track-accent': TRACK_ACCENTS[categoryId] } as CSSProperties
  }
}

const CATEGORY_ACCENT_VAR: Readonly<Record<string, string>> = {
  mandatory: '--purple',
  fluids: '--cat-fluids-accent',
  solids: '--cat-solids-accent',
  systems: '--cat-systems-accent',
  advanced_labs: '--cat-labs-accent',
  other_specialization: '--cat-other-accent',
  [GATEWAY_CATEGORY_ID]: '--cat-gateway-accent',
}

/** The same accent as a CSS color, for dots and swatches; unknown categories stay neutral. */
export function categoryAccentColor(categoryId: string | null | undefined): string {
  if (categoryId && Object.hasOwn(TRACK_ACCENTS, categoryId)) return TRACK_ACCENTS[categoryId]
  const accent = categoryId ? CATEGORY_ACCENT_VAR[categoryId] : undefined
  return accent ? `var(${accent})` : 'var(--text-muted)'
}

/** English display names for requirement categories (board data carries Hebrew only). */
const CATEGORY_TITLE_EN: Readonly<Record<string, string>> = {
  mandatory: 'Required',
  advanced_labs: 'Advanced labs',
  bioelectronics: 'Bioelectronics track',
  communications: 'Communications track',
  computer_systems: 'Computer systems track',
  control_autonomous: 'Control and autonomous systems track',
  cs_core: 'Computer science core courses',
  cs_elective: 'Computer science elective courses',
  cs_seminar: 'Computer science seminar',
  cs_workshop: 'Computer science workshop',
  devices_nanoelectronics: 'Devices and nanoelectronics track',
  elective_clusters: 'Elective clusters — total',
  elective_clusters_core: 'Elective clusters — core courses',
  electromagnetics_radiation: 'Electromagnetics and radiation track',
  electronic_materials: 'Electronic materials track',
  energy_renewables: 'Energy and renewables track',
  fluids: 'Core courses — fluids',
  hardware_exposure_elective: 'Elective — hardware exposure lab',
  information_systems: 'Information systems cluster',
  management: 'Management cluster',
  math_elective: 'Mathematics elective courses',
  ml_ai: 'Machine learning and AI track',
  multidisciplinary: 'Multidisciplinary track',
  operations_systems: 'Operations systems cluster',
  optics_photonics: 'Optics and photonics track',
  other_specialization: 'Specialization / additional elective courses',
  quantum: 'Quantum science and technology track',
  [GATEWAY_CATEGORY_ID]: 'Shaar Ruach courses',
  signal_processing: 'Signal processing track',
  solids: 'Core courses — solids',
  systems: 'Core courses — systems',
  vlsi: 'VLSI integrated circuits track',
}

/** Category title in the active locale; unknown Hebrew titles are identified by a neutral category code in English. */
export function categoryTitle(categoryId: string, hebrewTitle: string, locale: 'he' | 'en'): string {
  return locale === 'en' ? CATEGORY_TITLE_EN[categoryId] ?? (/[\u0590-\u05ff]/.test(hebrewTitle) ? (categoryId ? `Category (${categoryId})` : 'Category') : hebrewTitle) : hebrewTitle
}
