import { render, screen } from '@testing-library/react'
import NotFound from './not-found'

test('404 page is Hebrew RTL with a way back', () => {
  const { container } = render(<NotFound />)
  expect(container.querySelector('[dir="rtl"]')).not.toBeNull()
  expect(screen.getByRole('heading', { name: 'הדף לא נמצא' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'בחירת תוכנית' })).toHaveAttribute(
    'href',
    '/programs',
  )
  expect(screen.getByRole('link', { name: 'חזרה לדף הבית' })).toHaveAttribute(
    'href',
    '/',
  )
})
