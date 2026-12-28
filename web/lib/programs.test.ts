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

test('new university with the same family slug has its own defaults and archive', () => {
  const { buildProgramFamilies } = require('./programs') as typeof import('./programs')
  const { getProgramEntry } = require('../../shared/programs') as typeof import('../../shared/programs')
  const tau = getProgramEntry('mechanical_engineering_2027')!
  const other = { ...tau, institution: 'other', id: 'other:mechanical_engineering_2027', nameHe: 'תואר במוסד אחר' }
  const archive = { ...other, id: 'other:mechanical_engineering_2026', year: 2026, sourceYear: 2025, isFamilyDefault: false }
  const programs = [tau, other, archive]
  expect(buildProgramFamilies(programs, 'tau')[0].defaultProgram.id).toBe(tau.id)
  const result = buildProgramFamilies(programs, 'other')
  expect(result).toHaveLength(1)
  expect(result[0].defaultProgram).toMatchObject({ id: other.id, institution: 'other', name: other.nameHe })
  expect(result[0].archivePrograms.map(p => p.id)).toEqual([archive.id])
  expect(buildProgramFamilies(programs, 'missing')).toEqual([])
})

test('board manifest follows registered files without adding client code or exposing test fixtures', () => {
  const { mkdtempSync, writeFileSync, rmSync, mkdirSync } = require('node:fs')
  const { tmpdir } = require('node:os')
  const { shippedProgramIds } = require('../scripts/generate-program-board-manifest.cjs')
  const dir = mkdtempSync(path.join(tmpdir(), 'syllo-manifest-'))
  try {
    const rows = [{ id: 'new_degree_2031' }, { id: 'missing_2031' }, { id: 'folder_2031' }, { id: '../escape' }, { id: 'college:future_degree_2031' }]
    writeFileSync(path.join(dir, 'new_degree_2031.json'), '{}')
    writeFileSync(path.join(dir, 'unregistered_fixture.json'), '{}')
    if (process.platform !== 'win32') writeFileSync(path.join(dir, 'college:future_degree_2031.json'), '{}')
    mkdirSync(path.join(dir, 'folder_2031.json'))
    expect(shippedProgramIds(rows, dir)).toEqual(['new_degree_2031'])
    expect(isProgramAvailable('computer_science_2027')).toBe(true)
    expect(isProgramAvailable('industrial_engineering_2027')).toBe(false)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
