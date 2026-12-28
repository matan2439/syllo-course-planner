import { act, render, screen, waitFor } from '@testing-library/react'
import type { CourseInsightsResponse } from '../../../../api/ai/course_insights/types'
import { boardSyllabusOf } from '../../../../api/ai/course_insights/syllabus'
import { buildCourseDetails } from '../../../lib/course-details'
import CourseDetailsPanel from './CourseDetailsPanel'

jest.mock('./CourseAiChat', () => ({ __esModule: true, default: () => null }))
jest.mock('./CourseNotesSection', () => ({ __esModule: true, default: () => null }))
jest.mock('./CourseGradesSection', () => ({ __esModule: true, default: () => null }))

test.each([
  ['mechanical_engineering_years_1_2_2027', require('../../../../data/boards/mechanical_engineering_years_1_2_2027.json'), '0542-1510', 'סמסטר א׳', '01', 'בחינה סופית'],
  ['mechanical_engineering_years_1_2_2027', require('../../../../data/boards/mechanical_engineering_years_1_2_2027.json'), '0509-1647', 'סמסטר ב׳', '01', 'בחינה סופית ובוחן'],
  ['electrical_engineering_years_1_2_2027', require('../../../../data/boards/electrical_engineering_years_1_2_2027.json'), '0509-1746', 'סמסטר א׳', '01', 'בחינה סופית ובוחן'],
  ['electrical_engineering_years_1_2_2027', require('../../../../data/boards/electrical_engineering_years_1_2_2027.json'), '0509-1747', 'סמסטר ב׳', '04', 'בחינה סופית ובוחן'],
  ['mechanical_engineering_years_1_2_2027', require('../../../../data/boards/mechanical_engineering_years_1_2_2027.json'), '0581-1132', 'סמסטר ב׳', '01', 'דוח מעבדה'],
])('actual %s early mandatory-course data shows source assessment: %s', async (programId, board, courseId, term, group, assessment) => {
  const raw = board.semesters.flatMap((s: any) => s.courses).find((c: any) => c.course_id === courseId)
  // Actual board insights adapter; no live syllabus or paid calls.
  const source = boardSyllabusOf(raw)
  const response = { course_id: raw.course_id, name_he: raw.name_he, grades: { course_key: raw.course_id, has_data: false, passing_grade: 60, sources: [], overall: null, recent: null, trend: null, lecturers: [], terms: [] },
    syllabus: { course_id: raw.course_id, board: source, live: null, live_unavailable_reason: 'disabled' }, suggestions_he: [] } as CourseInsightsResponse
  const fetch = jest.fn(async () => response)
  render(<CourseDetailsPanel course={buildCourseDetails(raw)} programId={programId} onClose={() => {}} insightsFetch={fetch} />)
  const sourceAssessment = await screen.findByText(new RegExp(`קבוצה ${group} בלבד`))
  expect(sourceAssessment).toHaveTextContent('משקל הציון ושאר הקבוצות לא אומתו')
  expect(sourceAssessment).toHaveTextContent(term)
  expect(sourceAssessment).toHaveTextContent(assessment)
  expect(screen.getByText('הערכה במקור הרשמי המקושר')).toBeInTheDocument()
  expect(screen.getByText(/הערכה לא ידועה/)).toBeInTheDocument() // filter remains unknown
  expect(screen.getByRole('link', { name: /סילבוס/ })).toHaveAttribute('href', source.url)
  expect(fetch).toHaveBeenCalledWith(raw.course_id, programId)
})

test.each([['0509-1118','0509111801','0509111802'], ['0512-3561','0512356106','0512356101']])('scoped data for a different source is never presented as this card assessment: %s', async (cid, original, other) => {
  const board = require('../../../../data/boards/electrical_engineering_years_1_2_2027.json')
  const raw = board.semesters.flatMap((s: any) => s.courses).find((c: any) => c.course_id === cid)
  const source = boardSyllabusOf(raw)
  const response = { course_id: raw.course_id, name_he: raw.name_he, grades: { course_key: raw.course_id, has_data: false, passing_grade: 60, sources: [], overall: null, recent: null, trend: null, lecturers: [], terms: [] },
    syllabus: { course_id: raw.course_id, board: source, live: null, live_unavailable_reason: 'disabled' }, suggestions_he: [] } as CourseInsightsResponse
  const fetch = jest.fn(async () => response)
  const card = buildCourseDetails({ ...raw, syllabus_url: raw.syllabus_url.replace(original, other) })
  render(<CourseDetailsPanel course={card} programId="electrical_engineering_years_1_2_2027" onClose={() => {}} insightsFetch={fetch} />)
  // The returned source and card link name different groups (including B vs old A).
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
  await act(async () => { await Promise.resolve() })
  expect(screen.queryByText('הערכה במקור הרשמי המקושר')).not.toBeInTheDocument()
  expect(screen.getByText(/הערכה לא ידועה/)).toBeInTheDocument()
})
