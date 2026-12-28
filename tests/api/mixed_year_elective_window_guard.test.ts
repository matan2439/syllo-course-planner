/** Review-only regression demonstrating existing per-window CAS is not a degree-wide claim.
 * This is a documented launch blocker, not permission to admit an early elective.
 */
import { InMemoryBoardRepository } from '../../api/ai/board_repository';
import { programIdOfBoard, windowBoardId } from '../../shared/planner/window_board';

test('separate windows permit duplicate canonical course claims, so discovery must stay detached', async () => {
  const repo = new InMemoryBoardRepository();
  const programId = 'biomedical_engineering_2027';
  const early = windowBoardId(programId, 1);
  const ownerId = 'synthetic-bme-degree-user';
  expect(programIdOfBoard(early)).toBe(programId);

  const payload = (id: string, semesterId: string) => ({
    ownerId, programId: id, expectedVersion: null,
    semesters: [{ semesterId, courseIds: ['0555-2910'] }],
    proposalId: 'proposal-' + id, candidateId: 'candidate-' + id, idempotencyKey: 'key-' + id,
  });
  const results = await Promise.all([
    repo.commit(payload(early, 'year_2_semester_b')),
    repo.commit(payload(programId, 'year_3_semester_a')),
  ]);
  expect(results.map(r => [r.ok, r.board?.version])).toEqual([[true, 'bv_1'], [true, 'bv_1']]);
  expect((await repo.load(ownerId, early))?.semesters[0].courseIds).toEqual(['0555-2910']);
  expect((await repo.load(ownerId, programId))?.semesters[0].courseIds).toEqual(['0555-2910']);
});
