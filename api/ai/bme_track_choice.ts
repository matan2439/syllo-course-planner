/** Hidden BME review only: owner-bound existing versioned workspace document.
 * Never trust a choice/revision supplied by the AI request or transcript.
 */
import {
  BME_TRACK_PROGRAM_ID, bmeTrackChoiceSnapshotSchema, isBmeTrackChoiceScope,
  type BmeTrackChoiceSnapshot,
} from '../../shared/planner/bme-track-choice';
import { programIdOfBoard } from '../../shared/planner/window_board';
import { getStudentWorkspaceStore, type StudentWorkspaceStore } from './student_workspace_store';

export const BME_TRACK_DOCUMENT_SCOPE = 'degree_tracks:' + BME_TRACK_PROGRAM_ID;

/** Null means unavailable/disabled; revision 0 + null data means no saved choice.
 * Cross-degree requests cannot read the document. Both BME windows may load
 * the same canonical document; the degree-wide rule only rides the main board.
 */
export async function loadBmeTrackChoice(
  ownerId: string, programId: string, store?: Pick<StudentWorkspaceStore, 'load'>,
): Promise<BmeTrackChoiceSnapshot | null> {
  if (!ownerId || !isBmeTrackChoiceScope(programIdOfBoard(programId))) return null;
  try {
    const record = await (store ?? getStudentWorkspaceStore()).load(ownerId, BME_TRACK_DOCUMENT_SCOPE);
    const parsed = bmeTrackChoiceSnapshotSchema.safeParse(record ?? { revision: 0, data: null });
    return parsed.success ? parsed.data : null;
  } catch {
    return null; // Do not substitute client data or assume an earlier choice.
  }
}
