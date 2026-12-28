import { z } from 'zod';

const amount = z.number().finite().nonnegative();
const sourceIds = z.array(z.string().trim().min(1)).min(1);
const exactSourceReview = z.object({
  status: z.literal('needs_review'),
  scope: z.object({
    institution: z.string().min(1), program_id: z.string().min(1),
    source_year: z.number().int().positive(), tcid: z.string().min(1),
  }).strict(),
  reported_degree_semester_hours: amount,
  reported_mandatory_semester_hours: amount,
  listed_mandatory_semester_hours: amount,
  listed_mandatory_weighted_credits: amount,
  degree_weighted_credit_quota: z.null(),
  degree_source_ids: sourceIds,
  mandatory_source_ids: sourceIds,
}).strict();

const rangeSourceReview = exactSourceReview.extend({
  reported_degree_semester_hours: z.null(),
  reported_degree_semester_hours_range: z.tuple([amount, amount]).refine(([low, high]) => low < high),
  reported_mandatory_weighted_credits: amount,
}).strict();
const sourceReview = z.union([exactSourceReview, rangeSourceReview]);

export const degreeAmountReviewSchema = z.union([
  exactSourceReview, rangeSourceReview,
  z.object({ status: z.literal('needs_review'), source_data_invalid: z.literal(true) }).strict(),
]);
export type DegreeAmountReview = z.infer<typeof degreeAmountReviewSchema>;

export const DEGREE_AMOUNT_REVIEW_WARNING = 'מכסת התואר וחשבון השעות טעונים בירור מול המקור הרשמי; אין אישור להשלמת התואר.';

/** Absent marker preserves legacy. Present but malformed/mis-scoped never falls back to pass. */
export function readDegreeAmountReview(block: unknown, expectedProgramId?: string): DegreeAmountReview | undefined {
  if (!block || typeof block !== 'object' || !Object.prototype.hasOwnProperty.call(block, 'degree_amount_review')) return undefined;
  const parsed = sourceReview.safeParse((block as any).degree_amount_review);
  if (parsed.success && (!expectedProgramId || parsed.data.scope.program_id === expectedProgramId)) return parsed.data;
  return { status: 'needs_review', source_data_invalid: true };
}

/** The requirements and validation halves must agree; one-sided metadata
 * never authorizes completion. Existing boards with neither marker are legacy. */
export function readBoardDegreeAmountReview(meta: any, expectedProgramId?: string): DegreeAmountReview | undefined {
  const categories = readDegreeAmountReview(meta?.program_requirements_categories, expectedProgramId);
  const validation = readDegreeAmountReview(meta?.program_requirements_validation, expectedProgramId);
  if (!categories && !validation) return undefined;
  if (categories && validation && JSON.stringify(categories) === JSON.stringify(validation)) return categories;
  return { status: 'needs_review', source_data_invalid: true };
}

export function describeDegreeAmountReview(review: DegreeAmountReview): string {
  if ('source_data_invalid' in review) return DEGREE_AMOUNT_REVIEW_WARNING;
  if ('reported_degree_semester_hours_range' in review) {
    return `לפי ידיעון התואר (${review.scope.source_year}): ${review.reported_degree_semester_hours_range.join('–')} ש״ס (טווח מתואר, לא מכסה מאושרת); ` +
      `חובה לפי התקציר: ${review.reported_mandatory_semester_hours} ש״ס, ${review.reported_mandatory_weighted_credits} נ״ז משוקללות; ` +
      `רשימת חובה קבועה בלבד: ${review.listed_mandatory_semester_hours} ש״ס, ${review.listed_mandatory_weighted_credits} נ״ז משוקללות. ` +
      'מכסת נ״ז משוקללות לכל התואר לא נקבעה. ' + DEGREE_AMOUNT_REVIEW_WARNING;
  }
  return `לפי ידיעון התואר (${review.scope.source_year}): ${review.reported_degree_semester_hours} ש״ס לכל התואר; ` +
    `קורסי חובה: ${review.reported_mandatory_semester_hours} ש״ס לפי התקציר, ` +
    `${review.listed_mandatory_semester_hours} ש״ס לפי רשימת הקורסים, ` +
    `${review.listed_mandatory_weighted_credits} נ״ז משוקללות. ` +
    'מכסת נ״ז משוקללות לכל התואר לא נקבעה. ' + DEGREE_AMOUNT_REVIEW_WARNING;
}
