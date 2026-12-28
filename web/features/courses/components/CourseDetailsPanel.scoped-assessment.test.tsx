import { act, render, screen, waitFor } from '@testing-library/react'
import type { CourseInsightsResponse } from '../../../../api/ai/course_insights/types'
import { boardSyllabusOf } from '../../../../api/ai/course_insights/syllabus'
import { buildCourseDetails } from '../../../lib/course-details'
import CourseDetailsPanel from './CourseDetailsPanel'

jest.mock('./CourseAiChat', () => ({ __esModule: true, default: () => null }))
jest.mock('./CourseNotesSection', () => ({ __esModule: true, default: () => null }))
jest.mock('./CourseGradesSection', () => ({ __esModule: true, default: () => null }))

test.each([
  ['mechanical_engineering_years_1_2_2027', require('../../../../data/boards/mechanical_engineering_years_1_2_2027.json'), '0542-1510', 'סמסטר א׳'],
  ['mechanical_engineering_years_1_2_2027', require('../../../../data/boards/mechanical_engineering_years_1_2_2027.json'), '0509-1647', 'סמסטר ב׳'],
  ['electrical_engineering_years_1_2_2027', require('../../../../data/boards/electrical_engineering_years_1_2_2027.json'), '0509-1746', 'סמסטר א׳'],
])('actual %s early mandatory-course data shows source assessment: %s', async (programId, board, courseId, term) => {
  const raw = board.semesters.flatMap((s: any) => s.courses).find((c: any) => c.course_id === courseId)
  // Actual board insights adapter; no live syllabus or paid calls.
  const source = boardSyllabusOf(raw)
  const response = { course_id: raw.course_id, name_he: raw.name_he, grades: { course_key: raw.course_id, has_data: false, passing_grade: 60, sources: [], overall: null, recent: null, trend: null, lecturers: [], terms: [] },
    syllabus: { course_id: raw.course_id, board: source, live: null, live_unavailable_reason: 'disabled' }, suggestions_he: [] } as CourseInsightsResponse
  const fetch = jest.fn(async () => response)
  render(<CourseDetailsPanel course={buildCourseDetails(raw)} programId={programId} onClose={() => {}} insightsFetch={fetch} />)
  const sourceAssessment = await screen.findByText(/קבוצה 01 בלבד/)
  expect(sourceAssessment).toHaveTextContent('משקל הציון ושאר הקבוצות לא אומתו')
  expect(sourceAssessment).toHaveTextContent(term)
  expect(screen.getByText('הערכה במקור הרשמי המקושר')).toBeInTheDocument()
  expect(screen.getByText(/הערכה לא ידועה/)).toBeInTheDocument() // filter remains unknown
  expect(screen.getByRole('link', { name: /סילבוס/ })).toHaveAttribute('href', source.url)
  expect(fetch).toHaveBeenCalledWith(raw.course_id, programId)
})

test('scoped data for a different source is never presented as this card assessment', async () => {
  const board = require('../../../../data/boards/electrical_engineering_years_1_2_2027.json')
  const raw = board.semesters.flatMap((s: any) => s.courses).find((c: any) => c.course_id === '0509-1118')
  const source = boardSyllabusOf(raw)
  const response = { course_id: raw.course_id, name_he: raw.name_he, grades: { course_key: raw.course_id, has_data: false, passing_grade: 60, sources: [], overall: null, recent: null, trend: null, lecturers: [], terms: [] },
    syllabus: { course_id: raw.course_id, board: source, live: null, live_unavailable_reason: 'disabled' }, suggestions_he: [] } as CourseInsightsResponse
  const fetch = jest.fn(async () => response)
  const card = buildCourseDetails({ ...raw, syllabus_url: raw.syllabus_url.replace('0509111801', '0509111802') })
  render(<CourseDetailsPanel course={card} programId="electrical_engineering_years_1_2_2027" onClose={() => {}} insightsFetch={fetch} />)
  // The returned source is group 01 while this card carries group 02.
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
  await act(async () => { await Promise.resolve() })
  expect(screen.queryByText('הערכה במקור הרשמי המקושר')).not.toBeInTheDocument()
  expect(screen.getByText(/הערכה לא ידועה/)).toBeInTheDocument()
})
