import { fireEvent, render, screen, waitFor, act, within } from '@testing-library/react';
import StudentWorkspaceTools from './StudentWorkspaceTools';
import type { OfficialExamView } from '../../schedule/components/OfficialExamsPanel';
import { LocaleProvider, LOCALE_STORAGE_KEY, useLocale } from '../../locale/LocaleProvider';
jest.mock('../../auth/AuthProvider', () => ({ useAuth: () => ({ user: null, loading: false }) }));
import { programWorkspaceSchema, EMPTY_WEEKLY_SCHEDULE } from '../../../../shared/planner/student-workspace';
import { createEmptyBiddingDraft } from '../../../../shared/planner/bidding';
import * as client from '../lib/student-workspace-client';
jest.mock('../lib/student-workspace-client', () => {
  const actual = jest.requireActual('../lib/student-workspace-client');
  return { ...actual, loadStudentWorkspace: jest.fn(), saveStudentWorkspace: jest.fn(), restoreStudentPlan: jest.fn() };
});
const snapshot = { version: 'bv_1', catalogVersion: 'catalog_1', semesters: [{ semesterId: 'A', courseIds: ['C1'] }], courseNames: { C1: 'קורס' }, courseHours: { C1: 3 } };
const plan = (id: string, course: string) => ({ id, name: course, notes: '', catalogVersion: 'catalog_1', createdAt: 1, updatedAt: 1, semesters: [{ semesterId: 'A', courseIds: [course] }], weeklySchedule: EMPTY_WEEKLY_SCHEDULE });
beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  (client.loadStudentWorkspace as jest.Mock).mockResolvedValue({ revision: 0, data: programWorkspaceSchema.parse({}) });
  (client.saveStudentWorkspace as jest.Mock).mockImplementation(async (_program, revision, data) => ({ revision: revision + 1, data }));
});
const props = () => ({ programId: 'p_2027', snapshot, weeklySchedule: EMPTY_WEEKLY_SCHEDULE, onRestored: jest.fn() });

test('saved search bridge persists criteria through the workspace queue and rejects old owner callbacks', async () => {
  const onSearchLibrary = jest.fn();
  const view = render(<StudentWorkspaceTools {...props()} onSearchLibrary={onSearchLibrary} />);
  await waitFor(() => expect(onSearchLibrary.mock.calls.some(([value]) => value?.ready)).toBe(true));
  const library = onSearchLibrary.mock.calls.filter(([value]) => value?.ready).slice(-1)[0][0];
  const searches = [{ id: 'search_12345678', name: 'קורסי בחירה', query: '', filters: { minGrade: 80 } }];
  act(() => library.change(searches));
  await waitFor(() => expect((client.saveStudentWorkspace as jest.Mock).mock.calls.slice(-1)[0][2].courseSearches).toEqual(searches));
  const saved = (client.saveStudentWorkspace as jest.Mock).mock.calls.length;
  view.unmount();
  act(() => library.change([]));
  await act(async () => {});
  expect(client.saveStudentWorkspace).toHaveBeenCalledTimes(saved);
});

test('autosave preserves round archives and timetable options on the active plan only', async () => {
  const biddingRounds = [{ id: 'round_12345678', savedAt: 123, draft: createEmptyBiddingDraft(2026) }];
  const first = { ...plan('plan_11111111', 'C1'), biddingRounds };
  (client.loadStudentWorkspace as jest.Mock).mockResolvedValue({ revision: 1, data: programWorkspaceSchema.parse({ plans: [first], activePlanId: first.id, biddingRounds }) });
  const p = props();
  const view = render(<StudentWorkspaceTools {...p} />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'הוסף תוכנית' })).toBeEnabled());
  const weekly = { ...EMPTY_WEEKLY_SCHEDULE, busyTimes: [{ id: 'busy_12345678', day: 'א' as const, start: '09:00', end: '12:00', label: 'עבודה', semesterId: 'A' }] };
  view.rerender(<StudentWorkspaceTools {...p} weeklySchedule={weekly} />);
  await waitFor(() => expect((client.saveStudentWorkspace as jest.Mock).mock.calls.slice(-1)[0]?.[2]?.plans[0].weeklySchedule).toEqual(weekly));
  expect((client.saveStudentWorkspace as jest.Mock).mock.calls.slice(-1)[0][2].plans[0].biddingRounds).toEqual(biddingRounds);
});

test('starts with one slot, copies it into another and autosaves edits only into the active slot', async () => {
  const p = props();
  const view = render(<StudentWorkspaceTools {...p} />);
  await screen.findByRole('button', { name: 'תוכנית 1: תוכנית 1' });
  await waitFor(() => expect(client.saveStudentWorkspace).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole('button', { name: 'הוסף תוכנית' }));
  await waitFor(() => expect(client.saveStudentWorkspace).toHaveBeenCalledTimes(2));
  view.rerender(<StudentWorkspaceTools {...p} snapshot={{ ...snapshot, semesters: [{ semesterId: 'A', courseIds: ['C2'] }] }} weeklySchedule={{ ...EMPTY_WEEKLY_SCHEDULE, selections: { 'C2:2026:1': ['02'] } }} />);
  await waitFor(() => expect(client.saveStudentWorkspace).toHaveBeenCalledTimes(3));
  const data = (client.saveStudentWorkspace as jest.Mock).mock.calls[2][2];
  expect(data.plans.map((item: any) => item.semesters[0].courseIds)).toEqual([['C1'], ['C2']]);
  expect(data.plans[1].weeklySchedule.selections['C2:2026:1']).toEqual(['02']);
  expect(data.activePlanId).toBe(data.plans[1].id);
});

test('switching waits for both restored board and weekly state before enabling autosave', async () => {
  const p = props();
  const first = plan('plan_11111111', 'C1');
  const second = { ...plan('plan_22222222', 'C2'), weeklySchedule: { ...EMPTY_WEEKLY_SCHEDULE, selections: { 'C2:2026:1': ['02'] } } };
  (client.loadStudentWorkspace as jest.Mock).mockResolvedValue({ revision: 2, data: { ...programWorkspaceSchema.parse({ plans: [first, second] }), activePlanId: first.id } });
  (client.restoreStudentPlan as jest.Mock).mockResolvedValue({ weeklySchedule: second.weeklySchedule });
  const view = render(<StudentWorkspaceTools {...p} />);
  const secondSlot = await screen.findByRole('button', { name: 'תוכנית 2: C2' });
  await waitFor(() => expect(secondSlot).toBeEnabled());
  fireEvent.click(secondSlot);
  await waitFor(() => expect(p.onRestored).toHaveBeenCalledWith(second.weeklySchedule));
  view.rerender(<StudentWorkspaceTools {...p} snapshot={{ ...snapshot, version: 'bv_2', semesters: second.semesters }} />);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 800)); });
  expect((client.saveStudentWorkspace as jest.Mock).mock.calls.every((call) => JSON.stringify(call[2].plans[1]) === JSON.stringify(second))).toBe(true);
  view.rerender(<StudentWorkspaceTools {...p} snapshot={{ ...snapshot, version: 'bv_2', semesters: second.semesters }} weeklySchedule={second.weeklySchedule} />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'תוכנית 2: C2' })).toHaveAttribute('aria-pressed', 'true'));
  view.rerender(<StudentWorkspaceTools {...p} snapshot={{ ...snapshot, version: 'bv_3', semesters: [{ semesterId: 'A', courseIds: ['C2', 'C3'] }] }} weeklySchedule={second.weeklySchedule} />);
  await waitFor(() => expect((client.saveStudentWorkspace as jest.Mock).mock.calls.slice(-1)[0][2].plans[1].semesters[0].courseIds).toEqual(['C2', 'C3']));
  expect((client.saveStudentWorkspace as jest.Mock).mock.calls.slice(-1)[0][2].plans[0]).toEqual(first);
});

// Regression: switching slots on a hand-built board stayed on "loading" forever. The live board comes
// back with the semester column the student added (empty, not part of the older slot) and the timetable
// with a default term for it, so the old exact-echo check never passed and every slot stayed disabled.
test('a switch completes when the board returns an added empty semester and the timetable its default term', async () => {
  const p = props();
  const term = { year: 2026, semester: 1 as const };
  const first = plan('plan_11111111', 'C1');
  const second = { ...plan('plan_22222222', 'C2'), weeklySchedule: { ...EMPTY_WEEKLY_SCHEDULE, termMapping: { A: term }, selections: { 'C2:2026:1': ['02'] } } };
  (client.loadStudentWorkspace as jest.Mock).mockResolvedValue({ revision: 2, data: { ...programWorkspaceSchema.parse({ plans: [first, second] }), activePlanId: first.id } });
  (client.restoreStudentPlan as jest.Mock).mockResolvedValue({ board: { version: 'bv_2', semesters: second.semesters }, weeklySchedule: second.weeklySchedule });
  const view = render(<StudentWorkspaceTools {...p} />);
  const secondSlot = await screen.findByRole('button', { name: 'תוכנית 2: C2' });
  await waitFor(() => expect(secondSlot).toBeEnabled());
  fireEvent.click(secondSlot);
  await waitFor(() => expect(p.onRestored).toHaveBeenCalledWith(second.weeklySchedule));
  view.rerender(<StudentWorkspaceTools {...p}
    snapshot={{ ...snapshot, version: 'bv_2', semesters: [...second.semesters, { semesterId: 'year_5_semester_a', courseIds: [] }] }}
    weeklySchedule={{ ...second.weeklySchedule, termMapping: { A: term, year_5_semester_a: { year: 2028, semester: 1 } } }} />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'תוכנית 2: C2' })).toHaveAttribute('aria-pressed', 'true'));
  await waitFor(() => expect(screen.getByRole('button', { name: 'תוכנית 1: C1' })).toBeEnabled());
  expect(screen.queryByText('טוען תוכנית…')).not.toBeInTheDocument();
  // The other slot is untouched, and the active one now records the live board.
  const saved = (client.saveStudentWorkspace as jest.Mock).mock.calls.slice(-1)[0][2];
  expect(saved.plans[0]).toEqual(first);
  expect(saved.activePlanId).toBe(second.id);
});

test('a switch still waits while the board shows other courses than the target', async () => {
  const p = props(), first = plan('plan_11111111', 'C1'), second = plan('plan_22222222', 'C2');
  (client.loadStudentWorkspace as jest.Mock).mockResolvedValue({ revision: 2, data: { ...programWorkspaceSchema.parse({ plans: [first, second] }), activePlanId: first.id } });
  (client.restoreStudentPlan as jest.Mock).mockResolvedValue({ board: { version: 'bv_2', semesters: second.semesters }, weeklySchedule: second.weeklySchedule });
  render(<StudentWorkspaceTools {...p} />);
  const secondSlot = await screen.findByRole('button', { name: 'תוכנית 2: C2' });
  await waitFor(() => expect(secondSlot).toBeEnabled());
  fireEvent.click(secondSlot);
  await waitFor(() => expect(p.onRestored).toHaveBeenCalled());
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
  expect(screen.getByRole('button', { name: 'תוכנית 1: C1' })).toBeDisabled(); // still the old board: not landed
});

test('initial hydration preserves the authoritative live board and restores only the slot timetable', async () => {
  const p = { ...props(), onWeeklyHydrated: jest.fn() }, saved = { ...plan('plan_22222222', 'C2'), weeklySchedule: { ...EMPTY_WEEKLY_SCHEDULE, freeDays: ['ו' as const] } };
  (client.loadStudentWorkspace as jest.Mock).mockResolvedValue({ revision: 2, data: { ...programWorkspaceSchema.parse({ plans: [saved] }), activePlanId: saved.id } });
  const view = render(<StudentWorkspaceTools {...p} />);
  await waitFor(() => expect(p.onWeeklyHydrated).toHaveBeenCalledWith(saved.weeklySchedule));
  expect(client.restoreStudentPlan).not.toHaveBeenCalled();
  expect(client.saveStudentWorkspace).not.toHaveBeenCalled();
  view.rerender(<StudentWorkspaceTools {...p} weeklySchedule={saved.weeklySchedule} />);
  await waitFor(() => expect((client.saveStudentWorkspace as jest.Mock).mock.calls.slice(-1)[0][2].plans[0].semesters).toEqual(snapshot.semesters));
});

test('a rejected restore preserves the active slot and visible board', async () => {
  const p = props(), first = plan('plan_11111111', 'C1'), second = plan('plan_22222222', 'C2');
  (client.loadStudentWorkspace as jest.Mock).mockResolvedValue({ revision: 1, data: { ...programWorkspaceSchema.parse({ plans: [first, second] }), activePlanId: first.id } });
  (client.restoreStudentPlan as jest.Mock).mockRejectedValue(new client.WorkspaceError('PLAN_INVALID', ['Missing mandatory: C3']));
  render(<StudentWorkspaceTools {...p} />);
  const secondSlot = await screen.findByRole('button', { name: 'תוכנית 2: C2' });
  await waitFor(() => expect(secondSlot).toBeEnabled());
  fireEvent.click(secondSlot);
  await screen.findByText(/החלופה אינה עומדת בכללים העדכניים/);
  expect(screen.getByText(/Missing mandatory: C3/)).toBeInTheDocument();
  expect(p.onRestored).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'תוכנית 1: C1' })).toHaveAttribute('aria-pressed', 'true');
  expect(client.saveStudentWorkspace).not.toHaveBeenCalled();
});

test('an obsolete account load cannot populate the next account library', async () => {
  let finish: (value: unknown) => void = () => {};
  (client.loadStudentWorkspace as jest.Mock).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const view = render(<StudentWorkspaceTools key="account-a" {...props()} />);
  view.rerender(<StudentWorkspaceTools key="account-b" {...props()} />);
  await waitFor(() => expect(client.loadStudentWorkspace).toHaveBeenCalledTimes(2));
  finish({ revision: 1, data: { plans: [{ name: 'secret-other-account' }] } });
  await waitFor(() => expect(screen.queryByText('secret-other-account')).not.toBeInTheDocument());
});

test('migrating an unselected saved library preserves its alternatives and gives the live board its own slot', async () => {
  const saved = plan('plan_22222222', 'C2');
  (client.loadStudentWorkspace as jest.Mock).mockResolvedValue({ revision: 1, data: programWorkspaceSchema.parse({ plans: [saved] }) });
  render(<StudentWorkspaceTools {...props()} />);
  await waitFor(() => expect(client.saveStudentWorkspace).toHaveBeenCalled());
  const savedData = (client.saveStudentWorkspace as jest.Mock).mock.calls.slice(-1)[0][2];
  expect(savedData.plans[0]).toEqual(saved);
  expect(savedData.plans[1].semesters).toEqual(snapshot.semesters);
  expect(savedData.activePlanId).toBe(savedData.plans[1].id);
});

test('an interrupted switch recognizes the committed target without replacing the prior slot', async () => {
  const first = plan('plan_11111111', 'C1'), second = plan('plan_22222222', 'C2');
  (client.loadStudentWorkspace as jest.Mock).mockResolvedValue({ revision: 1, data: { ...programWorkspaceSchema.parse({ plans: [first, second] }), activePlanId: first.id } });
  render(<StudentWorkspaceTools {...props()} snapshot={{ ...snapshot, semesters: second.semesters }} />);
  await waitFor(() => expect(client.saveStudentWorkspace).toHaveBeenCalled());
  const savedData = (client.saveStudentWorkspace as jest.Mock).mock.calls.slice(-1)[0][2];
  expect(savedData.activePlanId).toBe(second.id);
  expect(savedData.plans).toEqual([first, second]);
  expect(client.restoreStudentPlan).not.toHaveBeenCalled();
});

test.each(['selected', 'recovered'])('hydrates the %s slot bidding when its weekly schedule already matches', async (selection) => {
  const originalBidding = { ...createEmptyBiddingDraft(2026), budget: 80 };
  const targetBidding = { ...createEmptyBiddingDraft(2026), budget: 150 };
  const first = { ...plan('plan_11111111', 'C1'), bidding: originalBidding };
  const second = { ...plan('plan_22222222', 'C2'), bidding: targetBidding };
  (client.loadStudentWorkspace as jest.Mock).mockResolvedValue({ revision: 1, data: programWorkspaceSchema.parse({ plans: [first, second], bidding: originalBidding, activePlanId: selection === 'selected' ? second.id : first.id }) });
  render(<StudentWorkspaceTools {...props()} snapshot={{ ...snapshot, semesters: second.semesters }} />);
  await waitFor(() => expect(client.saveStudentWorkspace).toHaveBeenCalled());
  const savedData = (client.saveStudentWorkspace as jest.Mock).mock.calls.slice(-1)[0][2];
  expect(savedData.activePlanId).toBe(second.id);
  expect(savedData.bidding).toEqual(targetBidding);
  expect(savedData.plans).toEqual([first, second]);
  expect(client.restoreStudentPlan).not.toHaveBeenCalled();
});

test('timetable import through the bidding portal saves only the active plan and opens the existing timetable', async () => {
  const original = { ...createEmptyBiddingDraft(2026), budget: 50, rulesConfirmed: true, entries: [{ id: 'old', label: 'ישן', kind: 'course' as const, courseId: 'C1', group: '01', points: 20, priority: 4, outcome: 'accepted' as const, members: [] }] };
  const first = { ...plan('plan_11111111', 'C1'), bidding: original }, second = { ...plan('plan_22222222', 'C2'), bidding: createEmptyBiddingDraft(2025) };
  const data = programWorkspaceSchema.parse({ plans: [first, second], activePlanId: first.id, bidding: original });
  (client.loadStudentWorkspace as jest.Mock).mockResolvedValue({ revision: 1, data });
  const target = document.createElement('div'); document.body.appendChild(target);
  const onOpenTimetable = jest.fn();
  const view = render(<StudentWorkspaceTools {...props()} biddingTarget={target} onOpenTimetable={onOpenTimetable} biddingTimetable={{ semesterId: 'A', term: { year: 2026, semester: 1 }, source: 'bidit', fetchedAt: '2026-10-01', hasClashes: false, rows: [{ courseId: 'C1', name: 'קורס', groupId: '02', group: '02', kind: 'שיעור', sourceYear: 2026, slots: [{ day: 'א', start: '10:00', end: '12:00' }] }] }} />);
  try {
    const button = await screen.findByRole('button', { name: 'הוספת 1 קבוצות חסרות לטיוטה' });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'בחירת קבוצות במערכת' }));
    expect(onOpenTimetable).toHaveBeenCalledTimes(1);
    expect(client.saveStudentWorkspace).not.toHaveBeenCalled();
    fireEvent.click(button);
    await waitFor(() => expect(client.saveStudentWorkspace).toHaveBeenCalled());
    const saved = (client.saveStudentWorkspace as jest.Mock).mock.calls.at(-1)[2];
    expect(saved.plans[0].bidding.entries).toEqual([...original.entries, expect.objectContaining({ courseId: 'C1', group: '02', priority: 5, points: 5 })]);
    expect(saved.plans[1]).toEqual(data.plans[1]);
    expect(saved.plans[0].weeklySchedule).toEqual(EMPTY_WEEKLY_SCHEDULE);
    expect(saved.bidding).toEqual(saved.plans[0].bidding);
  } finally { view.unmount(); target.remove(); }
});

function LanguageSwitch() {
  const { setLocale } = useLocale();
  return <button onClick={() => setLocale('en')}>Switch to English</button>;
}

test('English first plan and a subsequent new slot have English names in the mocked save payload', async () => {
  localStorage.setItem(LOCALE_STORAGE_KEY, 'en');
  render(<LocaleProvider><StudentWorkspaceTools {...props()} /></LocaleProvider>);
  await screen.findByRole('button', { name: 'Plan 1: Plan 1' });
  await waitFor(() => expect(client.saveStudentWorkspace).toHaveBeenCalledTimes(1));
  expect((client.saveStudentWorkspace as jest.Mock).mock.calls[0][2].plans[0].name).toBe('Plan 1');
  fireEvent.click(screen.getByRole('button', { name: 'Add a plan' }));
  await waitFor(() => expect(client.saveStudentWorkspace).toHaveBeenCalledTimes(2));
  expect((client.saveStudentWorkspace as jest.Mock).mock.calls[1][2].plans.map((p: any) => p.name)).toEqual(['Plan 1', 'Plan 2']);
});

test('blocked initial write error switches language in place while unsaved name remains unchanged', async () => {
  (client.saveStudentWorkspace as jest.Mock).mockRejectedValueOnce(new Error('blocked test write'));
  render(<LocaleProvider><LanguageSwitch /><StudentWorkspaceTools {...props()} /></LocaleProvider>);
  await screen.findByText(/הפעולה לא הושלמה/);
  await waitFor(() => expect(screen.getByLabelText('שם התוכנית הפעילה')).toHaveValue('תוכנית 1'));
  fireEvent.click(screen.getByRole('button', { name: 'Switch to English' }));
  expect(screen.getByText(/The operation did not finish/)).toBeInTheDocument();
  expect(screen.queryByText(/הפעולה לא הושלמה/)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  expect(screen.getByLabelText('Active plan name')).toHaveValue('תוכנית 1');
  expect(screen.getByText('Original name')).toBeInTheDocument();
  expect(client.saveStudentWorkspace).toHaveBeenCalledTimes(1);
  expect(client.restoreStudentPlan).not.toHaveBeenCalled();
});

test('bidding portal shows official scoped dates separately from manual dates and labels mismatched round, without writing them', async () => {
  const original = {...createEmptyBiddingDraft(2025), semester: 2 as const}
  const existing = {...plan('plan_11111111','C1'),bidding: original}
  const data = programWorkspaceSchema.parse({plans:[existing],activePlanId:existing.id,bidding:original})
  ;(client.loadStudentWorkspace as jest.Mock).mockResolvedValue({revision:1,data})
  const target = document.createElement('div'); document.body.appendChild(target)
  const refresh = jest.fn()
  const officialView: OfficialExamView = {
    programId:'mechanical_engineering_2027',semesterId:'year_1_semester_a',term:{year:2026,semester:1},
    status:'ready',refresh,courses:[{courseId:'0542-1510',name:'גרפיקה הנדסית'},{courseId:'0512-4266',name:'בטיחות'}],
    data:{institution:'tau',year:2026,semester:1,checkedAt:'2026-12-31T08:00:00Z',courses:[
      {courseId:'0542-1510',sourceUrl:'https://ims.tau.ac.il/tal/kr/search_l.aspx',status:'published',
        exams:[{courseId:'0542-1510',groupIds:['01'],kind:'a',date:'2027-02-07',start:'14:00',sourceUrls:['https://ims.tau.ac.il/tal/kr/Bhina_L.aspx']}]},
      {courseId:'0512-4266',sourceUrl:'https://ims.tau.ac.il/tal/kr/search_l.aspx',status:'published',
        exams:[{courseId:'0512-4266',groupIds:['01'],kind:'a',date:'2027-02-08',start:'09:00',sourceUrls:['https://ims.tau.ac.il/tal/kr/Bhina_L.aspx']}]},
    ]},
  }
  const view=render(<StudentWorkspaceTools {...props()} biddingTarget={target} officialExamView={officialView}/>)
  try {
    await waitFor(()=>expect(screen.getByText(/טיוטת הבידינג: 2025\/2026/)).toBeInTheDocument())
    const official=within(screen.getByRole('region',{name:'בחינות רשמיות לתכנון בידינג'}))
    const manual=within(screen.getByRole('region',{name:'מבחנים שהוזנו ידנית בתוכנית'}))
    expect(official.getByText('19 שעות בין זמני ההתחלה')).toBeInTheDocument()
    expect(official.getByText(/2026\/2027.*סמסטר א׳/)).toBeInTheDocument()
    expect(manual.getByText('לא הוזנו מבחנים.')).toBeInTheDocument()
    fireEvent.click(official.getByRole('button',{name:'רענון מועדים'}))
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(client.saveStudentWorkspace).not.toHaveBeenCalled()
    view.rerender(<StudentWorkspaceTools {...props()} biddingTarget={target} officialExamView={{...officialView,status:'loading',data:null}}/>)
    expect(official.queryByText('19 שעות בין זמני ההתחלה')).toBeNull()
    expect(official.getByText(/בודק מועדים רשמיים/)).toBeInTheDocument()
    expect(client.saveStudentWorkspace).not.toHaveBeenCalled()
    view.rerender(<StudentWorkspaceTools {...props()} biddingTarget={target} officialExamView={{
      ...officialView,status:'empty',data:null,courses:[{courseId:'unfilled-elective',name:'Elective placeholder'}],
    }}/>)
    expect(official.getByText('אין קורסים שניתן לבדוק עבורם בחינות רשמיות.')).toBeInTheDocument()
    expect(official.queryByText('אין קורסים משובצים בסמסטר זה.')).toBeNull()
    view.rerender(<StudentWorkspaceTools {...props()} biddingTarget={target} officialExamView={{
      ...officialView,status:'empty',data:null,courses:[],
    }}/>)
    expect(official.getByText('אין קורסים משובצים בסמסטר זה.')).toBeInTheDocument()
    expect(client.saveStudentWorkspace).not.toHaveBeenCalled()
  } finally {view.unmount();target.remove()}
})
