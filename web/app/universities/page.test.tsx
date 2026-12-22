import { render } from '@testing-library/react'
import { redirect } from 'next/navigation'
import UniversitiesPage from './page'
import { UNIVERSITIES } from '../../lib/universities'

jest.mock('next/navigation', () => ({
  redirect: jest.fn(),
}))

jest.mock('../../features/shell/components/ProductShell', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))

describe('/universities', () => {
  it('skips the picker straight to programs while one university is supported', () => {
    // Guard the premise: this test only makes sense with a single university.
    expect(UNIVERSITIES).toHaveLength(1)

    render(<UniversitiesPage />)

    expect(redirect).toHaveBeenCalledWith(
      `/programs?university=${UNIVERSITIES[0].id}`,
    )
  })
})
