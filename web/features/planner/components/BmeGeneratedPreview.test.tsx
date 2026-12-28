/** Review-only harness. Run after scripts/build_bme_hidden_preview.py into an
 * isolated directory. Nothing is loaded into the public board manifest. */
import { readFileSync } from 'fs'
import { join } from 'path'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { boardResponseToModel } from '../../../../shared/planner/adapters'
import { adaptRepository } from '../../../lib/repository'
import { adaptRequirements } from '../../../lib/requirements'
import { BME_TRACK_PROGRAM_ID as PROGRAM, type BmeTrackChoice, type BmeTrackChoiceSnapshot } from '../../../../shared/planner/bme-track-choice'
import { isServableProgramId } from '../../../../shared/programs'
import { windowBoardId } from '../../../../shared/planner/window_board'
import BmeDetachedReviewPanel from './BmeDetachedReviewPanel'
import BmeTrackChoicePanel from './BmeTrackChoicePanel'
import { useBmeTrackChoice } from '../hooks/use-bme-track-choice'
import type { DegreeRule } from '../../../../shared/planner/degree-rules'

const dir = process.env.BME_PREVIEW_DIR
const review = dir ? describe : describe.skip
const raw = (id: string) => JSON.parse(readFileSync(join(dir!, 'boards', id + '.json'), 'utf8'))
const earlyId = windowBoardId(PROGRAM, 1)

review('detached actual BME generated board and component preview', () => {
  const old = { ...process.env }
  beforeEach(() => {
    process.env.NEXT_PUBLIC_EDITABLE_DEGREE_PREVIEWS = PROGRAM
    process.env.VERCEL_ENV = process.env.NEXT_PUBLIC_VERCEL_ENV = 'preview'
  })
  afterEach(() => {
    for (const k of ['NEXT_PUBLIC_EDITABLE_DEGREE_PREVIEWS','VERCEL_ENV','NEXT_PUBLIC_VERCEL_ENV']) {
      if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]
    }
  })
  test('both generated boards parse and preserve all 83 distinct source ids; no phantom early placement', () => {
    const early = raw(earlyId), main = raw(PROGRAM)
    for (const board of [early, main]) expect(() => boardResponseToModel(board)).not.toThrow()
    const a = boardResponseToModel(early), b = boardResponseToModel(main)
    expect(a.semesters.flatMap(s => s.courses)).toHaveLength(25)
    expect(b.semesters.flatMap(s => s.courses)).toHaveLength(11)
    const ids = [...Object.keys(a.courseCatalog), ...Object.keys(b.courseCatalog)]
    expect(ids).toHaveLength(83)
    expect(new Set(ids).size).toBe(83)
    const repository = adaptRepository(main)
    expect(repository.totalCourses).toBe(47)
    expect(repository.categories).toHaveLength(1)
    expect(adaptRepository(early).totalCourses).toBe(0) // pending degree-wide count-once admission
    const courses = repository.categories.flatMap(c => c.courses)
    expect(courses.every(c => c.weeklyHours !== null)).toBe(true)
    expect(courses.filter(c => c.offeredInYear === null)).toHaveLength(9)
    expect(courses.find(c => c.id === '0555-4450')?.credits).toBeNull()
    const lab = courses.find(c => c.id === '0555-2910')!
    expect(lab).toMatchObject({ weeklyHours: 4, credits: 3.5, offered: ['A','B'] })
    expect(lab.prerequisiteStatus).toBe('unknown') // no group-specific evidence flattened
    expect(adaptRequirements(main)?.totalRequiredHours).toBe(190)
    expect(adaptRequirements(early)?.plannedHours).toBe(106)
    // A raw window-only success is not a degree certificate; the existing
    // generic panel would label 106 as whole-degree total. Keep this explicit
    // as a release blocker, not a claim that the preview fixes the UI route.
    expect(adaptRequirements(early)?.valid).toBe(true)
    expect(adaptRequirements(main)?.valid).toBe(false)
  })

  test('actual main rule panel reacts only to confirmed choice and never certifies biomechanics', async () => {
    const board = raw(PROGRAM)
    const rule: DegreeRule = board.metadata.degree_rules.find((r: DegreeRule) => r.rule_id === 'bme-two-track-core-selection')
    const params = rule.params as { required_core_members: Record<string,string[]> }
    const ids = [...params.required_core_members.imaging_and_sensing, ...params.required_core_members.materials_and_tissue,
      '0555-3110','0555-4550','0555-3140','0555-4713']
    const catalog = adaptRepository(board).categories.flatMap(c => c.courses)
    const sem: Record<string,string[]> = {}
    for (const id of ids) {
      const course = catalog.find(c => c.id === id)!
      const target = course.offered[0] === 'A' ? 'year_3_semester_a' : 'year_3_semester_b'
      ;(sem[target] ??= []).push(id)
    }
    const placements = Object.entries(sem).map(([semesterId, courseIds]) => ({ semesterId, courseIds }))
    let saved: BmeTrackChoiceSnapshot = { revision: 0, data: null }
    const transport = {
      load: async () => saved,
      save: async (_id: string, revision: number, data: BmeTrackChoice) => {
        if (revision !== saved.revision) throw { code: 'WORKSPACE_VERSION_CONFLICT' }
        saved = { revision: revision + 1, data }; return saved
      },
    }
    function Harness() {
      const choice = useBmeTrackChoice(PROGRAM, Boolean(rule), () => undefined, transport)
      return <>
        {choice && <BmeTrackChoicePanel choice={choice}/>}
        <BmeDetachedReviewPanel id={PROGRAM} board={board} semesters={placements} choice={choice?.snapshot}/>
      </>;
    }
    render(<Harness />)
    const trackRow = () => screen.getAllByText(/תנאי נוסף לתואר/, { selector: 'strong' })[0]
    expect(trackRow()).toHaveTextContent('נדרשת בדיקה')
    const imaging = screen.getByRole('checkbox', { name: 'דימות וחישה' })
    const tissue = screen.getByRole('checkbox', { name: 'הנדסת חומרים ורקמות' })
    await waitFor(() => expect(imaging).toBeEnabled())
    fireEvent.click(imaging); fireEvent.click(tissue)
    expect(trackRow()).toHaveTextContent('נדרשת בדיקה')
    fireEvent.click(screen.getByRole('button', { name: 'אשרו בחירה' }))
    await waitFor(() => expect(trackRow()).toHaveTextContent('תקין'))
    fireEvent.click(tissue)
    fireEvent.click(screen.getByRole('checkbox', { name: 'ביו-מכניקה של גוף האדם' }))
    fireEvent.click(screen.getByRole('button', { name: 'אשרו בחירה' }))
    await waitFor(() => expect(trackRow()).toHaveTextContent('נדרשת בדיקה'))
    expect(screen.getByText(/17.5/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /החל/ })).toBeNull()
  })

  test('early preview presents only window amount and source-wide mandatory hours, never early 106 as a degree total', () => {
    const board = raw(earlyId)
    render(<BmeDetachedReviewPanel id={earlyId} board={board} semesters={[]}/>)
    expect(screen.getByText(/106 ש״ס חובות בחלון בלבד/)).toBeInTheDocument()
    expect(screen.getByText(/144 ש״ס קורסי חובה/)).toBeInTheDocument()
    expect(screen.getByText(/החלת תוכנית חסומה/)).toBeInTheDocument()
    expect(screen.queryByText(/סה״כ נדרש לתואר: 106/)).toBeNull()
  })

  test('production remains hidden for both actual BME windows; active catalog adapters still parse', () => {
    process.env.VERCEL_ENV = 'production'
    for (const id of [PROGRAM, earlyId]) expect(isServableProgramId(id)).toBe(false)
    for (const id of ['mechanical_engineering_2027','electrical_engineering_2027','computer_science_2027']) {
      const board = JSON.parse(readFileSync(join(__dirname,'../../../../data/boards',id+'.json'),'utf8'))
      expect(boardResponseToModel(board).catalogRevision).toBeTruthy()
    }
  })
})
