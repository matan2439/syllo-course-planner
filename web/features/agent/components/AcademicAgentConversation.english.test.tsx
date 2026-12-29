import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import AcademicAgentConversation from './AcademicAgentConversation'
import { LocaleProvider, LOCALE_STORAGE_KEY } from '../../locale/LocaleProvider'
import type { ConversationResponse } from '../../../../shared/planner/conversation-wire'

jest.mock('../../auth/AuthProvider', () => ({ useAuth: () => ({ refreshCreditBalance: jest.fn() }) }))
beforeEach(() => localStorage.clear())

test('English mode: assistant chrome is English and build sends a supported English skip phrase + locale', async () => {
  localStorage.setItem(LOCALE_STORAGE_KEY, 'en')
  const send = jest.fn(async (_request: { transcript: unknown; locale?: 'he' | 'en' }) =>
    ({ outcome: 'conversation', message_he: 'Building.', events: [] } satisfies ConversationResponse))
  render(
    <LocaleProvider>
      <AcademicAgentConversation
        programId="mechanical_engineering_2027"
        sessionToken="00000000-0000-4000-8000-000000000000"
        boardVersion={null}
        academicStatusDigest="as_1"
        preferenceDigest="pref_1"
        sendConversationFn={send}
      />
    </LocaleProvider>,
  )
  expect(screen.getByRole('heading', { name: 'Planning assistant' })).toBeInTheDocument()
  expect(screen.getByText('How can I help plan your degree?')).toBeInTheDocument()
  expect(screen.getByTestId('academic-agent-conversation')).toHaveAttribute('dir', 'ltr')
  fireEvent.click(screen.getByRole('button', { name: 'Just build me a plan' }))
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
  expect(send.mock.calls[0][0].locale).toBe('en')
  expect(send.mock.calls[0][0].transcript).toEqual([{ role: 'user', text: 'Just build the plan' }])
})
