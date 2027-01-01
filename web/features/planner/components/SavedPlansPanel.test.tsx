import { fireEvent, render, screen } from '@testing-library/react';
import SavedPlansPanel from './SavedPlansPanel';
import { LocaleProvider, LOCALE_STORAGE_KEY } from '../../locale/LocaleProvider';
jest.mock('../../auth/AuthProvider', () => ({ useAuth: () => ({ user: null, loading: false }) }));
beforeEach(() => localStorage.clear());
const plans = [{ id: 'plan_11111111', name: 'A', notes: '', createdAt: 1, updatedAt: 1, catalogVersion: 'old', semesters: [{ semesterId: 'A', courseIds: ['C1'] }], weeklySchedule: { termMapping: {}, selections: {}, freeDays: [] } }];

test('numbered slots add and rename the active combination inline with quiet advanced actions', () => {
  const onCreate = jest.fn(), onRestore = jest.fn(), onChange = jest.fn();
  render(<SavedPlansPanel plans={plans} activePlanId={plans[0].id} ready busy={false} courseNames={{ C1: 'Course' }} courseHours={{ C1: 3 }} onCreate={onCreate} onChange={onChange} onRestore={onRestore} onDelete={jest.fn()} onDuplicate={jest.fn()} />);
  expect(screen.getByRole('button', { name: 'תוכנית 1: A' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.change(screen.getByLabelText('שם התוכנית הפעילה'), { target: { value: 'גיבוי' } });
  fireEvent.blur(screen.getByLabelText('שם התוכנית הפעילה'));
  expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ name: 'גיבוי' }));
  fireEvent.click(screen.getByRole('button', { name: 'הוסף תוכנית' }));
  expect(onCreate).toHaveBeenCalledWith('תוכנית 2');
  expect(screen.queryByText('אמת וטען')).not.toBeInTheDocument();
  expect(screen.getByRole('group', { name: 'פעולות לתוכנית' })).toBeInTheDocument();
  expect(screen.queryByLabelText('הערות לתוכנית')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'הערות' }));
  expect(screen.getByLabelText('הערות לתוכנית')).toBeInTheDocument();
});

test('a long active plan name keeps its full text reachable (tooltip + ellipsis, wider field)', () => {
  // Live check 2026-12-23: the plan name was silently clipped in the
  // toolbar field with no way to see the rest.
  const longName = 'תוכנית מעודכנת עם שם ארוך במיוחד שלא נכנס בשדה צר';
  render(<SavedPlansPanel plans={[{ ...plans[0], name: longName }]} activePlanId={plans[0].id} ready busy={false} courseNames={{ C1: 'Course' }} courseHours={{ C1: 3 }} onCreate={jest.fn()} onChange={jest.fn()} onRestore={jest.fn()} onDelete={jest.fn()} onDuplicate={jest.fn()} />);
  const input = screen.getByLabelText('שם התוכנית הפעילה');
  expect(input).toHaveValue(longName);
  expect(input).toHaveAttribute('title', longName);
  expect(input.className).toContain('text-ellipsis');
  expect(input.closest('form')?.className).toContain('sm:max-w-80');
});

test('English mode identifies a stored Hebrew name without renaming it or changing its identity', () => {
  localStorage.setItem(LOCALE_STORAGE_KEY, 'en');
  const onChange = jest.fn(), onCreate = jest.fn(), stored = { ...plans[0], name: 'תוכנית 1' };
  render(<LocaleProvider><SavedPlansPanel plans={[stored]} activePlanId={stored.id} ready busy={false} courseNames={{}} courseHours={{}} onCreate={onCreate} onChange={onChange} onRestore={jest.fn()} onDelete={jest.fn()} onDuplicate={jest.fn()} /></LocaleProvider>);
  const input = screen.getByLabelText('Active plan name');
  expect(input).toHaveValue(stored.name);
  expect(input).toHaveAttribute('dir', 'auto');
  expect(input).toHaveAccessibleDescription('Original name');
  expect(screen.getByRole('button', { name: 'Plan 1: Original: תוכנית 1' })).toHaveAttribute('aria-pressed','true');
  fireEvent.blur(input);
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Add a plan' }));
  expect(onCreate).toHaveBeenCalledWith('Plan 2');
});

test('plan toolbar controls are 44px touch targets like the actions menu', () => {
  // h-11/w-11/min-h-11 = 44px, the standard the adjacent ⋯ summary
  // (min-h-11 min-w-11) and placed-course cards already use. The numbered
  // plan slots and add button were h-9 w-9 (36px).
  const two = [plans[0], { ...plans[0], id: 'plan_22222222', name: 'B' }];
  render(<SavedPlansPanel plans={two} activePlanId={two[0].id} ready busy={false} courseNames={{}} courseHours={{}} onCreate={jest.fn()} onChange={jest.fn()} onRestore={jest.fn()} onDelete={jest.fn()} onDuplicate={jest.fn()} />);
  for (const name of ['תוכנית 1: A', 'תוכנית 2: B', 'הוסף תוכנית']) {
    expect(screen.getByRole('button', { name }).className).toContain('h-11 w-11');
  }
  expect(screen.getByLabelText('שם התוכנית הפעילה').className).toContain('min-h-11');
  // Menu actions share the `button` class const.
  expect(screen.getByRole('button', { name: 'הערות' }).className).toContain('min-h-11');
  fireEvent.click(screen.getByRole('button', { name: 'השווה' }));
  const compare = screen.getAllByRole('checkbox')[0];
  expect(compare.closest('label')?.className).toContain('min-h-11');
});
