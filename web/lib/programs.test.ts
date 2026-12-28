/**
 * Program registry for the Next picker (web/lib/programs.ts): pure data +
 * resolution helpers; no planner logic.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_PROGRAM_ID,
  getProgram,
  isProgramAvailable,
  listProgramFamilies,
  programQuery,
  resolveProgram,
} from './programs';

test('families expose shipped Hebrew names, tracks and default versions', () => {
  const families = listProgramFamilies();
  expect(families.length).toBeGreaterThanOrEqual(2);

  const mech = families.find((f) => f.id === 'mechanical_engineering')!;
  expect(mech.name).toBe('הנדסה מכנית');
  expect(mech.track).toBeNull();
  expect(mech.defaultProgram.id).toBe('mechanical_engineering_2027');
  expect(mech.archivePrograms.map((p) => p.id)).toEqual([
    'mechanical_engineering_2025',
  ]);

  const bio = families.find((f) => f.id === 'mechanical_engineering_biomedical')!;
  expect(bio.track).toBe('מגמה בהנדסה ביו-רפואית');
});

test('getProgram resolves the default for missing or unknown ids', () => {
  expect(getProgram(undefined).id).toBe(DEFAULT_PROGRAM_ID);
  expect(getProgram('no_such_program').id).toBe(DEFAULT_PROGRAM_ID);
  expect(getProgram('mechanical_engineering_2025').id).toBe(
    'mechanical_engineering_2025'
  );
});

test('resolveProgram fails closed for an explicitly requested unregistered program', () => {
  expect(resolveProgram('electrical_engineering_2027')?.id).toBe('electrical_engineering_2027');
  expect(resolveProgram('no_such_program')).toBeNull();
  expect(resolveProgram(undefined)?.id).toBe(DEFAULT_PROGRAM_ID);
});

test('programs carry the shipped board JSON filename', () => {
  expect(getProgram('mechanical_engineering_2027').boardJsonFile).toBe(
    'mechanical_semester_board_2027.json'
  );
  expect(getProgram('mechanical_engineering_2025').boardJsonFile).toBe(
    'mechanical_semester_board.json'
  );
});

test('programQuery is empty for the default and a query string otherwise', () => {
  expect(programQuery(DEFAULT_PROGRAM_ID)).toBe('');
  expect(programQuery(undefined)).toBe('');
  expect(programQuery('mechanical_engineering_2025')).toBe(
    '?program=mechanical_engineering_2025'
  );
});

test('availability matches the shipped planner boards, not registry status', () => {
  const all = listProgramFamilies().flatMap((f) => [
    f.defaultProgram,
    ...f.archivePrograms,
  ]);
  for (const p of all) {
    const boardShips = existsSync(
      path.join(__dirname, '..', '..', 'data', 'boards', `${p.id}.json`),
    );
    expect({ id: p.id, available: p.available }).toEqual({
      id: p.id,
      available: boardShips,
    });
  }
  // Live in the registry but no board ships: must not be linked as openable.
  expect(getProgram('mechanical_engineering_2025')).toMatchObject({
    status: 'live',
    available: false,
  });
  expect(
    getProgram('mechanical_engineering_biomedical_track_2025'),
  ).toMatchObject({ status: 'live', available: false });
  expect(isProgramAvailable('mechanical_engineering_2025')).toBe(false);
  expect(isProgramAvailable(undefined)).toBe(false);
  // Live and explicitly public, with a shipped board.
  expect(getProgram('electrical_engineering_2027')).toMatchObject({
    status: 'live',
    available: true,
  });
  // Live since 2026-12-28, with a shipped board.
  expect(getProgram('computer_science_2027')).toMatchObject({
    status: 'live',
    available: true,
  });
});
