import { render, waitFor } from '@testing-library/react'
import ThemeAwareFavicon from './ThemeAwareFavicon'

const LIGHT =
  '/_next/image?url=%2Fbrand%2Fsyllo-mark-light.png&w=128&q=90'
const DARK =
  '/_next/image?url=%2Fbrand%2Fsyllo-mark-dark.png&w=128&q=90'

function faviconHref() {
  return document.getElementById('syllo-favicon')?.getAttribute('href')
}

beforeEach(() => {
  document.documentElement.dataset.theme = 'dark'
  document.head.innerHTML = `<link id="syllo-favicon" rel="icon" type="image/png" href="${LIGHT}">`
})

afterEach(() => {
  document.documentElement.removeAttribute('data-theme')
  document.head.innerHTML = ''
})

test('keeps the browser icon aligned with explicit theme changes', async () => {
  render(<ThemeAwareFavicon />)

  await waitFor(() => expect(faviconHref()).toBe(DARK))

  document.documentElement.dataset.theme = 'light'
  await waitFor(() => expect(faviconHref()).toBe(LIGHT))
})
