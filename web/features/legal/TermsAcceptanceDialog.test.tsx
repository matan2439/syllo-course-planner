import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import TermsAcceptanceDialog from './TermsAcceptanceDialog'
import { TERMS_PRESENTATION_VERSION, type SiteTermsStatus, type SiteTermsAcceptResult } from '../../../shared/legal/site_terms'

const REQUIRED: Extract<SiteTermsStatus, { state: 'required' }> = {
  state: 'required',
  challenge: 'synthetic-form-challenge-00000000001',
  release: {
    state: 'published', releaseId: 'synthetic-release-1',
    terms: { version: 'terms-1', sha256: 'a'.repeat(64), href: '/legal/archive/terms-1' },
    privacyNotice: { version: 'notice-1', sha256: 'b'.repeat(64), href: '/legal/archive/notice-1' },
    presentationVersion: TERMS_PRESENTATION_VERSION,
  },
}
const ACCEPTED: Extract<SiteTermsStatus, { state: 'accepted' }> = {
  state: 'accepted', release: REQUIRED.release, acceptedAt: '2026-01-01T00:00:00Z',
}

function props() {
  return {
    status: REQUIRED as SiteTermsStatus,
    onAccept: jest.fn().mockResolvedValue({ ok: true, status: ACCEPTED }),
    onAccepted: jest.fn(),
    onDecline: jest.fn(),
    onRefresh: jest.fn(),
  }
}

// JSDOM does not implement the native dialog modality/focus trap. Tests
// exercise event semantics; native keyboard containment is a browser QA item.
beforeEach(() => {
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: { configurable: true, value: function (this: HTMLDialogElement) { this.setAttribute('open', '') } },
    close: { configurable: true, value: function (this: HTMLDialogElement) { this.removeAttribute('open') } },
  })
})

test('only required server status renders dialog; accepted or unapproved do not render', () => {
  const p = props()
  const { rerender } = render(<TermsAcceptanceDialog {...p} status={{ state: 'not_available' }} />)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  rerender(<TermsAcceptanceDialog {...p} status={ACCEPTED} />)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(p.onAccept).not.toHaveBeenCalled()
})

test('checkbox starts off; browsing either document does not accept; submit sends the exact release', async () => {
  const p = props()
  render(<TermsAcceptanceDialog {...p} />)
  expect(screen.getByRole('dialog')).toHaveAccessibleName('לפני שממשיכים')
  const checkbox = screen.getByRole('checkbox')
  const submit = screen.getByRole('button', { name: 'אישור והמשך' })
  expect(checkbox).not.toBeChecked()
  expect(submit).toBeDisabled()
  expect(screen.getByRole('link', { name: /תנאי שימוש/ })).toHaveAttribute('href', REQUIRED.release.terms.href)
  expect(screen.getByRole('link', { name: /מדיניות פרטיות/ })).toHaveAttribute('href', REQUIRED.release.privacyNotice.href)
  for (const link of screen.getAllByRole('link')) {
    expect(link).toHaveAttribute('target', '_blank')
  }
  fireEvent.click(submit)
  expect(p.onAccept).not.toHaveBeenCalled()
  fireEvent.click(checkbox)
  expect(submit).toBeEnabled()
  expect(p.onAccept).not.toHaveBeenCalled()
  fireEvent.click(checkbox)
  expect(submit).toBeDisabled()
  fireEvent.click(checkbox)
  fireEvent.click(submit)
  await waitFor(() => expect(p.onAccepted).toHaveBeenCalledWith(ACCEPTED))
  expect(p.onAccept).toHaveBeenCalledWith({
    action: 'accept', releaseId: REQUIRED.release.releaseId, termsSha256: REQUIRED.release.terms.sha256,
    privacyNoticeSha256: REQUIRED.release.privacyNotice.sha256, presentationVersion: TERMS_PRESENTATION_VERSION,
    challenge: REQUIRED.challenge, agreed: true,
  })
})

test('failure never marks acceptance; stale release requires refresh; not now never accepts', async () => {
  const p = props()
  p.onAccept.mockResolvedValue({ ok: false, code: 'RELEASE_CHANGED' })
  render(<TermsAcceptanceDialog {...p} />)
  fireEvent.click(screen.getByRole('button', { name: 'לא כעת' }))
  expect(p.onDecline).toHaveBeenCalledTimes(1)
  expect(p.onAccept).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(screen.getByRole('button', { name: 'אישור והמשך' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('יש לעדכן')
  expect(screen.getByRole('button', { name: 'אישור והמשך' })).toBeDisabled()
  fireEvent.click(screen.getByRole('button', { name: 'עדכון פרטים' }))
  expect(p.onRefresh).toHaveBeenCalled()
  expect(p.onAccepted).not.toHaveBeenCalled()
})

test('a new challenge resets checkbox and an old in-flight response is ignored', async () => {
  const p = props()
  let resolve!: (result: SiteTermsAcceptResult) => void
  p.onAccept.mockReturnValue(new Promise<SiteTermsAcceptResult>((res) => { resolve = res }))
  const { rerender } = render(<TermsAcceptanceDialog {...p} />)
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(screen.getByRole('button', { name: 'אישור והמשך' }))
  expect(screen.getByRole('button', { name: 'שומר אישור…' })).toBeDisabled()
  rerender(<TermsAcceptanceDialog {...p} status={{ ...REQUIRED, challenge: REQUIRED.challenge + '-new-owner' }} />)
  expect(screen.getByRole('checkbox')).not.toBeChecked()
  await act(async () => resolve({ ok: true, status: ACCEPTED }))
  expect(p.onAccepted).not.toHaveBeenCalled()
})

test('transport failure can be retried, but never asserts receipt until server confirms', async () => {
  const p = props()
  p.onAccept.mockRejectedValueOnce(new Error('network'))
  render(<TermsAcceptanceDialog {...p} />)
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(screen.getByRole('button', { name: 'אישור והמשך' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('האישור לא נשמר')
  expect(p.onAccepted).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'אישור והמשך' }))
  await waitFor(() => expect(p.onAccepted).toHaveBeenCalledWith(ACCEPTED))
})
