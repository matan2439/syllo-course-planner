import { getUniversity, searchUniversities, UNIVERSITIES } from './universities'

test('university search matches Hebrew or English names and falls back to TAU', () => {
  expect(searchUniversities('תל אביב').map((u) => u.id)).toEqual(['tau'])
  expect(searchUniversities('tel aviv').map((u) => u.id)).toEqual(['tau'])
  expect(searchUniversities('טכניון')).toEqual([])
  expect(searchUniversities('')).toHaveLength(UNIVERSITIES.length)
  expect(getUniversity('unknown').id).toBe('tau')
})

test('university display follows active configuration and handles a missing logo', () => {
  const { universityView, resolveUniversity } = require('./universities') as typeof import('./universities')
  const { INSTITUTIONS } = require('../../shared/institutions') as typeof import('../../shared/institutions')
  const tau = INSTITUTIONS[0]
  expect(universityView([tau, { ...tau, id: 'college', nameHe: 'מכללה', logo: undefined }, { ...tau, id: 'inactive', active: false }]).map(u => u.id)).toEqual(['tau', 'college'])
  expect(resolveUniversity('not_registered')).toBeNull()
})
