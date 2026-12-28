import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import BmeTrackChoicePanel from './BmeTrackChoicePanel'
import { useBmeTrackChoice } from '../hooks/use-bme-track-choice'
import { BME_TRACK_CATALOG_KEY, BME_TRACK_PROGRAM_ID,
  type BmeTrackChoice, type BmeTrackChoiceSnapshot } from '../../../../shared/planner/bme-track-choice'

const savedEnv = { ...process.env }
beforeEach(() => {
  process.env.NEXT_PUBLIC_EDITABLE_DEGREE_PREVIEWS = BME_TRACK_PROGRAM_ID
  process.env.VERCEL_ENV = 'preview'
  process.env.NEXT_PUBLIC_VERCEL_ENV = 'preview'
})
afterEach(() => {
  for (const k of ['NEXT_PUBLIC_EDITABLE_DEGREE_PREVIEWS', 'VERCEL_ENV', 'NEXT_PUBLIC_VERCEL_ENV'] as const) {
    if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k]
  }
})

function Harness({ programId = BME_TRACK_PROGRAM_ID, load, save, onEdit = () => undefined }: {
  programId?: string
  load: (id: string) => Promise<BmeTrackChoiceSnapshot>
  save: (id: string, revision: number, data: BmeTrackChoice) => Promise<BmeTrackChoiceSnapshot>
  onEdit?: () => void
}) {
  const choice = useBmeTrackChoice(programId, true, onEdit, { load, save })
  return choice ? <><BmeTrackChoicePanel choice={choice} />
    <output data-testid="saved-revision">{choice.snapshot?.revision ?? 'unknown'}</output></> : null
}

test('only explicitly confirmed pair is saved at canonical revision; editing invalidates old proposal', async () => {
  const load = jest.fn(async () => ({ revision: 0, data: null }))
  const save = jest.fn(async (_id: string, revision: number, data: BmeTrackChoice) => ({ revision: revision + 1, data }))
  const onEdit = jest.fn()
  render(<Harness load={load} save={save} onEdit={onEdit} />)
  const imaging = await screen.findByRole('checkbox', { name: 'דימות וחישה' })
  const confirm = screen.getByRole('button', { name: 'אשרו בחירה' })
  await waitFor(() => expect(imaging).toBeEnabled())
  fireEvent.click(imaging)
  expect(confirm).toBeDisabled()
  expect(save).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('checkbox', { name: 'הנדסת חומרים ורקמות' }))
  expect(confirm).toBeEnabled()
  expect(screen.getByRole('checkbox', { name: 'ביו-מכניקה של גוף האדם' })).toBeDisabled()
  fireEvent.click(confirm)
  await waitFor(() => expect(save).toHaveBeenCalledWith(BME_TRACK_PROGRAM_ID, 0, {
    catalog_key: BME_TRACK_CATALOG_KEY, track_ids: ['imaging_and_sensing', 'materials_and_tissue'],
  }))
  await waitFor(() => expect(screen.getByTestId('saved-revision')).toHaveTextContent('1'))
  expect(onEdit).toHaveBeenCalled()
})

test('a competing revision is not silently overwritten, and stale choice is not authoritative', async () => {
  const load = jest.fn(async () => ({ revision: 0, data: null }))
  const save = jest.fn(async () => { throw { code: 'WORKSPACE_VERSION_CONFLICT' } })
  render(<Harness load={load} save={save} />)
  const imaging = await screen.findByRole('checkbox', { name: 'דימות וחישה' })
  await waitFor(() => expect(imaging).toBeEnabled())
  fireEvent.click(imaging)
  fireEvent.click(screen.getByRole('checkbox', { name: 'הנדסת חומרים ורקמות' }))
  fireEvent.click(screen.getByRole('button', { name: 'אשרו בחירה' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('הבחירה השתנתה')
  expect(screen.getByTestId('saved-revision')).toHaveTextContent('unknown')
  expect(save).toHaveBeenCalledTimes(1)
})

test('active other degree or production BME renders no track editor and performs no reads', () => {
  const load = jest.fn(async () => ({ revision: 0, data: null }))
  const save = jest.fn(async () => ({ revision: 1, data: null }))
  const { rerender } = render(<Harness programId="mechanical_engineering_2027" load={load} save={save} />)
  expect(screen.queryByRole('checkbox')).toBeNull()
  process.env.VERCEL_ENV = 'production'
  rerender(<Harness programId={BME_TRACK_PROGRAM_ID} load={load} save={save} />)
  expect(screen.queryByRole('checkbox')).toBeNull()
  expect(load).not.toHaveBeenCalled()
});

test('after another tab wins, reload and explicitly reconfirm using the new revision', async () => {
  const initial: BmeTrackChoiceSnapshot = { revision: 0, data: null }
  const other: BmeTrackChoiceSnapshot = { revision: 1, data: {
    catalog_key: BME_TRACK_CATALOG_KEY, track_ids: ['imaging_and_sensing', 'materials_and_tissue'],
  } }
  const load = jest.fn(async (): Promise<BmeTrackChoiceSnapshot> => other)
    .mockResolvedValueOnce(initial)
  let attempts = 0
  const save = jest.fn(async (_id: string, rev: number, data: BmeTrackChoice): Promise<BmeTrackChoiceSnapshot> => {
    if (attempts++ === 0) throw { code: 'WORKSPACE_VERSION_CONFLICT' }
    return { revision: rev + 1, data }
  })
  render(<Harness load={load} save={save} />)
  const imaging = await screen.findByRole('checkbox', { name: 'דימות וחישה' })
  await waitFor(() => expect(imaging).toBeEnabled())
  fireEvent.click(imaging)
  fireEvent.click(screen.getByRole('checkbox', { name: 'הנדסת חומרים ורקמות' }))
  fireEvent.click(screen.getByRole('button', { name: 'אשרו בחירה' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('הבחירה השתנתה')
  fireEvent.click(screen.getByRole('button', { name: 'רעננו בחירה' }))
  await waitFor(() => expect(screen.getByTestId('saved-revision')).toHaveTextContent('1'))
  const tissue = screen.getByRole('checkbox', { name: 'הנדסת חומרים ורקמות' })
  expect(tissue).toBeChecked()
  fireEvent.click(tissue)
  fireEvent.click(screen.getByRole('checkbox', { name: 'ביו-מכניקה של גוף האדם' }))
  fireEvent.click(screen.getByRole('button', { name: 'אשרו בחירה' }))
  await waitFor(() => expect(save).toHaveBeenLastCalledWith(BME_TRACK_PROGRAM_ID, 1, {
    catalog_key: BME_TRACK_CATALOG_KEY, track_ids: ['biomechanics', 'imaging_and_sensing'],
  }))
  await waitFor(() => expect(screen.getByTestId('saved-revision')).toHaveTextContent('2'))
});
