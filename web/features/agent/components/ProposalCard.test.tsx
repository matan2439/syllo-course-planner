import { render, screen } from '@testing-library/react'
import ProposalCard from './ProposalCard'
import type { ConversationProposal } from '../../../../shared/planner/conversation-wire'

const proposal = {
  alternatives: [{ candidate_id: 'c1' }],
  summary_he: '## שינויים עיקריים\n- הוספתי **מבוא ל-CFD**',
  tradeoffs_he: [
    'הקדם הרשמי לא כובד: [מערכת השעות](https://www.tau.ac.il/he/engineering) מציינת דרישה אחרת',
  ],
} as unknown as ConversationProposal

test('tradeoffs render markdown links as links, never raw markdown or bare URLs', () => {
  const { container } = render(<ProposalCard proposal={proposal} />)
  expect(screen.getByText('לא כובד במלואו:')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'מערכת השעות' }))
    .toHaveAttribute('href', 'https://www.tau.ac.il/he/engineering')
  expect(container.textContent).not.toContain('[מערכת השעות]')
  expect(container.textContent).not.toContain('https://www.tau.ac.il')
})
