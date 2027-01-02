import { render, screen, within } from '@testing-library/react'
import ProductShell from './ProductShell'

jest.mock('./ShaderGradientBackground', () => ({
  __esModule: true,
  default: () => <div aria-hidden="true" />,
}))

describe('ProductShell header', () => {
  test('wraps the header navigation so every control can remain inside a narrow viewport', () => {
    render(
      <ProductShell>
        <div>תוכן</div>
      </ProductShell>,
    )

    const header = screen.getByRole('banner')
    expect(header).toHaveClass('flex-wrap')
    expect(within(header).getByRole('navigation')).toHaveClass('w-full', 'flex-wrap')
  })

  test('shows the current program as a chip that links to the program picker', () => {
    render(
      <ProductShell programId="mechanical_engineering_2025">
        <div>תוכן</div>
      </ProductShell>,
    )

    const chip = screen.getByRole('link', { name: /החלפת תוכנית/ })
    expect(chip).toHaveAttribute('href', '/programs?program=mechanical_engineering_2025')
    expect(chip).toHaveTextContent('הנדסה מכנית · 2025')
  })

  test('header chips are 44px touch targets, like the language buttons beside them', () => {
    // min-h-11/min-w-11 are Tailwind's 2.75rem = 44px. The program, theme,
    // contrast and account chips were ~30px tall (contrast ~40px wide, the
    // signed-in avatar button an explicit 30x30) while the language buttons
    // in the same row already had a 44px floor in globals.css.
    render(
      <ProductShell programId="mechanical_engineering_2025">
        <div>תוכן</div>
      </ProductShell>,
    )

    expect(screen.getByRole('link', { name: /החלפת תוכנית/ })).toHaveClass('min-h-11')
    expect(screen.getByRole('button', { name: /מעבר למצב (לילה|יום)/ })).toHaveClass('min-h-11')
    expect(screen.getByRole('button', { name: 'ניגודיות גבוהה' })).toHaveClass('min-h-11', 'min-w-11')
    expect(screen.getByRole('button', { name: /התחברות|הפרופיל שלי|החשבון שלי/ })).toHaveClass('min-h-11')
  })

  test('renders no chip without a program and renders the progress slot', () => {
    render(
      <ProductShell progress={<span>שעות 84/160</span>}>
        <div>תוכן</div>
      </ProductShell>,
    )

    expect(screen.queryByRole('link', { name: /החלפת תוכנית/ })).not.toBeInTheDocument()
    expect(screen.getByText('שעות 84/160')).toBeInTheDocument()
  })
})
