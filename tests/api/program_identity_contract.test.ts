import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { boardIdentity, legacyBoardIdentity } from '../../shared/planner/program-identity';
import { isServableProgramId } from '../../shared/programs';
import { readBoardArtifact } from '../../api/ai/board_artifact';
import { loadLocalBoardJson } from '../../api/ai/board_loader';
import { buildConstraintModel } from '../../api/ai/planner_model';
import { parseProgramVersionId } from '../../api/board';
import { windowBoardId } from '../../shared/planner/window_board';

const fixture = JSON.parse(readFileSync(join(__dirname, '../fixtures/program_identity_contract.json'), 'utf8'));
const template = JSON.parse(readFileSync(join(__dirname, '../fixtures/synthetic_program_board.json'), 'utf8'));

test.each(fixture.valid as Array<{ id: string; programId: string; institutionId: string | null; databaseProgramKey: string; academicYear: number; segments: string[] }>)('logical identity is identical across storage boundaries: $id', ({ id, ...expected }) => {
  expect(boardIdentity(id)).toEqual({ boardId: id, ...expected });
  expect(parseProgramVersionId(id)).toEqual({ base: expected.databaseProgramKey, year: expected.academicYear });
  expect(legacyBoardIdentity(id) !== null).toBe(expected.institutionId === null);
});
test.each(fixture.invalid as string[])('invalid/path-like ID is never accepted: %s', (id: string) => {
  expect(boardIdentity(id)).toBeNull();
  expect(parseProgramVersionId(id)).toBeNull();
  expect(loadLocalBoardJson(id)).toBeNull();
});
test('foreign namespace is not servable through the existing TAU routes, including unregistered windows', () => {
  for (const id of ['alpha:engineering_2027', windowBoardId('alpha:engineering_2027', 1)]) {
    expect(isServableProgramId(id)).toBe(false);
    expect(loadLocalBoardJson(id)).toBeNull();
  }
});

test('two isolated offline institutions with identical course IDs carry independent facts and rules into the real planner model', () => {
  const root = mkdtempSync(join(tmpdir(), 'syllo-board-scope-'));
  const a = 'alpha:engineering_2027', b = 'beta:engineering_2027';
  const courseId = '0599-3101';
  function candidate(id: string, hours: number, total: number, offering: string) {
    const identity = boardIdentity(id)!;
    const board = JSON.parse(JSON.stringify(template));
    board.metadata.catalog_scope = { institution_id: identity.institutionId, program_id: identity.programId, board_id: id };
    board.metadata.program_requirements_categories.total_required_hours = total;
    const course = board.metadata.program_repository_courses.find((c: any) => c.course_id === courseId);
    Object.assign(course, {
      name_he: 'Synthetic ' + identity.institutionId, weekly_hours: hours,
      offered_semesters: [offering.toUpperCase()], effective_allowed_semesters: ['year_3_semester_' + offering],
      syllabus_url: 'https://' + identity.institutionId + '.example.invalid/syllabus',
      prerequisites: hours === 3 ? ['0599-3001'] : ['0599-4001'],
    });
    // A different cap is part of the rules data, not owner-specific code.
    board.metadata.program_requirements_categories.categories.find((c: any) => c.category_id === 'alpha').max_courses = hours === 3 ? 2 : 1;
    return board;
  }
  function write(id: string, obj: any) {
    const file = join(root, ...boardIdentity(id)!.segments);
    mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, JSON.stringify(obj));
  }
  try {
    const alpha = candidate(a, 3, 24, 'a'), beta = candidate(b, 6, 30, 'b');
    write(a, alpha); write(b, beta);
    const readA: any = readBoardArtifact(a, root), readB: any = readBoardArtifact(b, root);
    expect(readA.metadata.program_repository_courses.find((c: any) => c.course_id === courseId)).toMatchObject({ name_he: 'Synthetic alpha', syllabus_url: 'https://alpha.example.invalid/syllabus' });
    expect(readB.metadata.program_repository_courses.find((c: any) => c.course_id === courseId)).toMatchObject({ name_he: 'Synthetic beta', syllabus_url: 'https://beta.example.invalid/syllabus' });
    const modelA = buildConstraintModel(readA, {}), modelB = buildConstraintModel(readB, {});
    expect([modelA.degreeRequiredHours, modelB.degreeRequiredHours]).toEqual([24, 30]);
    expect([modelA.categories.find(c => c.id === 'alpha')?.maxCourses, modelB.categories.find(c => c.id === 'alpha')?.maxCourses]).toEqual([2, 1]);
    expect(modelA.profiles.get(courseId)).toMatchObject({ hours: 3, name_he: 'Synthetic alpha', offered_semesters: ['A'], prerequisites: ['0599-3001'], syllabus_url: 'https://alpha.example.invalid/syllabus' });
    expect(modelB.profiles.get(courseId)).toMatchObject({ hours: 6, name_he: 'Synthetic beta', offered_semesters: ['B'], prerequisites: ['0599-4001'], syllabus_url: 'https://beta.example.invalid/syllabus' });
    expect(readBoardArtifact('gamma:engineering_2027', root)).toBeNull();
    expect(readBoardArtifact('engineering_2027', root)).toBeNull();
    // Copying a valid namespaced snapshot into the other path cannot transfer its evidence.
    write(b, alpha);
    expect(readBoardArtifact(b, root)).toBeNull();
    const earlyB = windowBoardId(b, 1);
    write(earlyB, beta);
    expect(readBoardArtifact(earlyB, root)).toBeNull();
    beta.metadata.catalog_scope.board_id = earlyB;
    write(earlyB, beta);
    expect(readBoardArtifact(earlyB, root)).not.toBeNull();
  } finally { rmSync(root, { recursive: true, force: true }); }
});
