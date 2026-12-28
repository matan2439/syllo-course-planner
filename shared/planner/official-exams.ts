import { z } from 'zod';

const courseId = z.string().regex(/^\d{4}-\d{4}$/);
const date = z.string().regex(/^20\d{2}-\d{2}-\d{2}$/).refine(v => {
  const d = new Date(v + 'T00:00:00Z');
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v;
});
const officialUrl = z.string().url().refine(v => {
  const u = new URL(v);
  return u.origin === 'https://ims.tau.ac.il' && /^\/tal\/kr\/(?:Bhina_L|search_l)\.aspx$/i.test(u.pathname);
});
export const officialExamSchema = z.object({
  courseId, groupIds: z.array(z.string().regex(/^\d{2,3}$/)).min(1),
  kind: z.enum(['a', 'b', 'other']), date,
  start: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).nullable(),
  sourceUrls: z.array(officialUrl).min(1),
});
export type OfficialExam = z.infer<typeof officialExamSchema>;
export const officialExamResponseSchema = z.object({
  institution: z.literal('tau'), year: z.number().int(), semester: z.union([z.literal(1), z.literal(2)]),
  checkedAt: z.string().datetime(),
  courses: z.array(z.object({
    courseId, sourceUrl: officialUrl,
    status: z.enum(['published', 'partial', 'not_published', 'unavailable']),
    exams: z.array(officialExamSchema),
  })),
});
export type OfficialExamResponse = z.infer<typeof officialExamResponseSchema>;
