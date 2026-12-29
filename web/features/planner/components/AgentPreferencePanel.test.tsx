import { fireEvent, render, screen, within } from '@testing-library/react'
import AgentPreferencePanel from './AgentPreferencePanel'
import { EMPTY_ACADEMIC_STATUS } from '../../courses/components/CompletedCoursesPanel'
import { buildGeneratePlanRequest } from '../lib/build-plan-request'

const gateway = {
  id: 'shaar_ruach', title: 'שער רוח', minCourses: 3, selectedCount: 0, satisfied: false, missingCount: 3, selectedCourseIds: [],
}

test('picking a שער רוח assessment type reaches the plan request preferences', () => {
  const setGatewayAssessments = jest.fn()
  render(
    <AgentPreferencePanel
      programId="mechanical_engineering_2027" pickerCourses={[]} catalogHoursById={{}}
      academicStatus={EMPTY_ACADEMIC_STATUS} updateAcademicStatus={() => undefined}
      maxHours="" setMaxHours={() => undefined} priorHours="" setPriorHours={() => undefined}
      gatewayCategory={gateway as never}
      wantIds={[]} setWantIds={() => undefined} excludeIds={[]} setExcludeIds={() => undefined}
      gatewayAssessments={[]} setGatewayAssessments={setGatewayAssessments}
      exclusionsNoneConfirmed={false} setExclusionsNoneConfirmed={() => undefined}
      updatePreferenceVersion={() => undefined} onProfileChange={() => undefined}
      proposal={null} stale={false} alwaysOpen
    />,
  )
  fireEvent.click(screen.getByRole('checkbox', { name: 'עבודה או פרויקט' }))
  expect(setGatewayAssessments).toHaveBeenCalledWith(['paper'])

  const request = buildGeneratePlanRequest({ semesters: [] } as never, undefined, {
    maxHours: '', priorHours: '', wantIds: [], excludeIds: [], exclusionsNoneConfirmed: false,
    gatewayAssessments: ['paper'], programId: 'mechanical_engineering_2027', academicStatus: EMPTY_ACADEMIC_STATUS,
    catalogHoursById: {}, applyAcademicStatus: () => ({}),
  })
  expect(request.preferences).toEqual({ gateway_assessment_types: ['paper'] })
})

test('the profile documents how to represent exemptions (course, שער רוח, hours-only)', () => {
  render(
    <AgentPreferencePanel
      programId="mechanical_engineering_2027" pickerCourses={[]} catalogHoursById={{}}
      academicStatus={EMPTY_ACADEMIC_STATUS} updateAcademicStatus={() => undefined}
      maxHours="" setMaxHours={() => undefined} priorHours="" setPriorHours={() => undefined}
      gatewayCategory={gateway as never}
      wantIds={[]} setWantIds={() => undefined} excludeIds={[]} setExcludeIds={() => undefined}
      gatewayAssessments={[]} setGatewayAssessments={() => undefined}
      exclusionsNoneConfirmed={false} setExclusionsNoneConfirmed={() => undefined}
      updatePreferenceVersion={() => undefined} onProfileChange={() => undefined}
      proposal={null} stale={false} alwaysOpen part="studies"
    />,
  )
  const section = screen.getByRole('region', { name: 'פטורים' })
  const disclosure = within(section).getByText('איך מזינים פטור?').closest('details')!
  expect(disclosure).not.toHaveAttribute('open')
  expect(screen.getByText('סך ש״ש שהושלמו (לא תוספת)')).toBeVisible()
  fireEvent.click(within(section).getByText('איך מזינים פטור?'))
  expect(disclosure).toHaveAttribute('open')
  // Course exemption -> mark the course as completed.
  expect(within(section).getByText(/פטור מקורס ספציפי/)).toBeTruthy()
  // שער רוח exemption -> the completed-count input covers it.
  expect(within(section).getByText(/פטור שער רוח/)).toBeTruthy()
  // Hours-only exemption (Rover) -> prior-hours total, with the total-not-additive caveat.
  expect(within(section).getByText(/רובר/)).toBeTruthy()
  expect(within(section).getByText(/סך השעות/)).toBeTruthy()
  // The explanation sits BEFORE the fields it explains, not buried below them.
  const completedHeading = screen.getByText('קורסים שהשלמתי')
  expect(section.compareDocumentPosition(completedHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(within(section).getByText(/בהמשך/)).toBeTruthy()
  // Honest about the missing first-class exemption record.
  expect(within(section).getByText(/אין עדיין רישום פטור נפרד/)).toBeTruthy()
})

test('the profile asks for the current year in the degree (שנה א׳–ו׳) and reports it as a number', () => {
  const onCurrentDegreeYearChange = jest.fn()
  render(
    <AgentPreferencePanel
      programId="mechanical_engineering_2027" pickerCourses={[]} catalogHoursById={{}}
      academicStatus={EMPTY_ACADEMIC_STATUS} updateAcademicStatus={() => undefined}
      maxHours="" setMaxHours={() => undefined} priorHours="" setPriorHours={() => undefined}
      wantIds={[]} setWantIds={() => undefined} excludeIds={[]} setExcludeIds={() => undefined}
      exclusionsNoneConfirmed={false} setExclusionsNoneConfirmed={() => undefined}
      updatePreferenceVersion={() => undefined} onProfileChange={() => undefined}
      proposal={null} stale={false} alwaysOpen
      currentDegreeYear={null} onCurrentDegreeYearChange={onCurrentDegreeYearChange}
    />,
  )
  const group = screen.getByRole('radiogroup', { name: 'השנה שלי בתואר' })
  const options = within(group).getAllByRole('radio')
  expect(options.map((o) => o.textContent)).toEqual(['שנה א׳', 'שנה ב׳', 'שנה ג׳', 'שנה ד׳', 'שנה ה׳', 'שנה ו׳'])
  expect(options.every((o) => o.getAttribute('aria-checked') === 'false')).toBe(true)
  fireEvent.click(within(group).getByRole('radio', { name: 'שנה ג׳' }))
  expect(onCurrentDegreeYearChange).toHaveBeenCalledWith(3)
})
