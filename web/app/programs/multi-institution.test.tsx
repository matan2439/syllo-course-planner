import { render, screen } from '@testing-library/react'
import ProgramsPage from './page'

jest.mock('../../features/shell/components/ProductShell', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))
jest.mock('../../../data/config/institutions.json', () => {
  const real = jest.requireActual('../../../data/config/institutions.json')
  return { ...real, institutions: [...real.institutions, {
    ...real.institutions[0], id: 'college', nameHe: 'מוסד בדיקה', nameEn: 'Test College', logo: undefined,
  }] }
})
jest.mock('../../../data/config/programs.json', () => {
  const real = jest.requireActual('../../../data/config/programs.json')
  const tau = real.programs.find((p: any) => p.id === 'mechanical_engineering_2027')
  return { ...real, programs: [...real.programs, {
    ...tau, institution: 'college', id: 'college:mechanical_engineering_2027',
    nameHe: 'הנדסה במוסד הבדיקה', familyDescriptionHe: 'תוכנית בדיקה', status: 'live',
  }] }
})

test('a selected institution shows only its own family, and an unshipped board cannot open', async () => {
  render(await ProgramsPage({ searchParams: Promise.resolve({ university: 'college' }) }))
  expect(screen.getByText('מוסד בדיקה')).toBeInTheDocument()
  expect(screen.getByText('הנדסה במוסד הבדיקה')).toBeInTheDocument()
  expect(screen.queryByText('הנדסה מכנית')).not.toBeInTheDocument()
  expect(screen.queryByText('הנדסת חשמל')).not.toBeInTheDocument()
  expect(screen.getByText(/הנתונים של תוכנית זו עדיין אינם זמינים/)).toBeInTheDocument()
  expect(screen.getAllByRole('link').map(a => a.getAttribute('href'))).toEqual(['/universities'])
})

test('returning from a program resolves its institution without the university query parameter', async () => {
  render(await ProgramsPage({ searchParams: Promise.resolve({ program: 'college:mechanical_engineering_2027' }) }))
  expect(screen.getByText('מוסד בדיקה')).toBeInTheDocument()
  expect(screen.getByText('תוכנית נוכחית')).toBeInTheDocument()
  expect(screen.queryByText('הנדסה מכנית')).not.toBeInTheDocument()
})
