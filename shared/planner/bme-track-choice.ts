import { z } from 'zod';
import { getProgramEntry, isEditableDegreePreview } from '../programs';
import { programIdOfBoard } from './window_board';

/** Hidden-preview source scope, not a public/live capability. */
export const BME_TRACK_PROGRAM_ID = 'biomedical_engineering_2027';
export const BME_TRACK_CATALOG_KEY = 'tau:7623:2026:4-4-2:v1';
export const BME_TRACK_IDS = ['imaging_and_sensing', 'materials_and_tissue', 'biomechanics'] as const;
export type BmeTrackId = typeof BME_TRACK_IDS[number];

/** Only a confirmed pair, or an explicit clear (not an inferred choice). */
export const bmeTrackChoiceSchema = z.object({
  catalog_key: z.literal(BME_TRACK_CATALOG_KEY),
  track_ids: z.array(z.enum(BME_TRACK_IDS)).max(2)
    .refine(ids => (ids.length === 0 || ids.length === 2) && new Set(ids).size === ids.length)
    .transform(ids => [...ids].sort()),
}).strict();
export type BmeTrackChoice = z.infer<typeof bmeTrackChoiceSchema>;

export const bmeTrackChoiceSnapshotSchema = z.object({
  revision: z.number().int().nonnegative().safe(),
  data: bmeTrackChoiceSchema.nullable(),
}).strict().refine(s => s.revision === 0 ? s.data === null : s.data !== null);
export type BmeTrackChoiceSnapshot = z.infer<typeof bmeTrackChoiceSnapshotSchema>;

export function isBmeHiddenDraft(id: string): boolean {
  const programId = programIdOfBoard(id);
  if (programId !== BME_TRACK_PROGRAM_ID) return false;
  const entry = getProgramEntry(programId);
  return entry?.status === 'draft' && !entry.publicPlanner;
}
export function isBmeDegreePreview(id: string): boolean {
  return isBmeHiddenDraft(id) && isEditableDegreePreview(programIdOfBoard(id));
}

/** Choices are stored at the canonical degree, never a window identifier. */
export function isBmeTrackChoiceScope(id: string): boolean {
  return id === BME_TRACK_PROGRAM_ID && isBmeDegreePreview(id);
}
