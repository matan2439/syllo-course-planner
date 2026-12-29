import type { AssistantLocale } from '../../shared/planner/conversation-wire';
/**
 * שער רוח final-assessment type — the student may prefer an exam, a take-home exam or a
 * paper/project. Classified from the official syllabus assessment line (its leading
 * "מטלת סיום" label), falling back to the BIDIT timetable's moed type. Unknown stays null.
 */
import { getInstitution, DEFAULT_INSTITUTION_ID } from '../../shared/institutions';

export const GATEWAY_ASSESSMENT_TYPES = ['final_exam', 'home_exam', 'paper'] as const;
export type GatewayAssessmentType = typeof GATEWAY_ASSESSMENT_TYPES[number];

export const GATEWAY_CATEGORY_ID = getInstitution(DEFAULT_INSTITUTION_ID)?.generalRequirement?.categoryId ?? 'shaar_ruach';

function classify(text: string): GatewayAssessmentType | null {
  const t = text.trim();
  if (/^(בחינת בית|take[- ]home)/i.test(t)) return 'home_exam';
  if (/^(בחינה סופית|final exam)/i.test(t)) return 'final_exam';
  if (/^(עבודת? |עבודה|פרוי?קט|רפרט|project|paper)/i.test(t)) return 'paper';
  return null;
}

export function gatewayAssessmentType(course: any): GatewayAssessmentType | null {
  const syllabus = typeof course?.syllabus_assessment_he === 'string' ? classify(course.syllabus_assessment_he) : null;
  if (syllabus) return syllabus;
  for (const term of Object.values(course?.bidit_schedule_2027 ?? {}) as any[]) {
    for (const group of term?.groups ?? []) {
      for (const moed of group?.assessment ?? []) {
        const type = typeof moed === 'string' ? classify(moed) : null;
        if (type) return type;
      }
    }
  }
  return null;
}

/** שער רוח course ids whose KNOWN assessment type is not one the student selected. */
export function gatewayAssessmentMismatchIds(board: any, types: readonly string[] | undefined): string[] {
  if (!types?.length) return [];
  const wanted = new Set(types);
  const courses: any[] = [...(board?.metadata?.program_repository_courses ?? [])];
  for (const s of board?.semesters ?? []) courses.push(...(s?.courses ?? []));
  const ids = new Set<string>();
  for (const c of courses) {
    if (c?.category_id !== GATEWAY_CATEGORY_ID || typeof c?.course_id !== 'string') continue;
    const type = gatewayAssessmentType(c);
    if (type && !wanted.has(type)) ids.add(c.course_id);
  }
  return [...ids];
}

/**
 * Soft default preference (not a hard filter): when the student stated NO
 * assessment-type choice, a שער רוח course whose VERIFIED assessment is a
 * paper/project/assignment with no final exam gets a small fit bonus in the
 * planner's interest_fit slot, so it wins ties against exam/unknown courses
 * but never overrides legality, completion, or an explicit want/unwanted.
 * Any explicit student choice disables the default entirely — their request
 * governs (the hard mismatch exclusion above then applies instead).
 * Unknown assessment gets NO bonus and is never guessed as paper.
 */
export const GATEWAY_PAPER_SOFT_FIT = 0.2;

export function gatewayPaperPreferenceFitById(
  board: any,
  explicitTypes: readonly string[] | undefined,
): Map<string, number> {
  const fit = new Map<string, number>();
  if (explicitTypes?.length) return fit;
  const courses: any[] = [...(board?.metadata?.program_repository_courses ?? [])];
  for (const s of board?.semesters ?? []) courses.push(...(s?.courses ?? []));
  for (const c of courses) {
    if (typeof c?.course_id !== 'string' || fit.has(c.course_id)) continue;
    if (c?.category_id !== GATEWAY_CATEGORY_ID && c?.program_category_id !== GATEWAY_CATEGORY_ID) continue;
    if (gatewayAssessmentType(c) === 'paper') fit.set(c.course_id, GATEWAY_PAPER_SOFT_FIT);
  }
  return fit;
}

export interface GatewayNoteCourse {
  nameHe: string;
  courseId?: string;
  type: GatewayAssessmentType | null | undefined;
}

/**
 * One factual Hebrew note for the proposal card naming each placed שער רוח
 * course's assessment. Paper courses say why they were preferred (soft
 * default, or the student's own choice); unknown assessment is stated as
 * "אין נתון הערכה" — never guessed. Null when no gateway course is placed.
 */
export function gatewayAssessmentNoteHe(
  courses: readonly GatewayNoteCourse[],
  explicitTypes: readonly string[] | undefined,
  locale: AssistantLocale = 'he',
): string | null {
  if (!courses.length) return null;
  const explicit = explicitTypes?.length ? new Set(explicitTypes) : null;
  const parts = courses.map(({ nameHe, courseId, type }) => {
    if (locale === 'en') {
      const name = courseId ?? (/[א-ת]/.test(nameHe) ? `Original: ${nameHe}` : nameHe);
      if (type === 'paper') return explicit?.has('paper')
        ? `${name} — Paper/project without a final exam, as you chose`
        : `${name} — Paper/project without a final exam (assessment record); preferred as a soft default, which you may change`;
      if (type === 'final_exam') return `${name} — Final exam, according to the assessment record`;
      if (type === 'home_exam') return `${name} — Take-home exam, according to the assessment record`;
      return `${name} — No assessment data, so no assessment type was assumed`;
    }
    if (type === 'paper') {
      return explicit?.has('paper')
        ? `${nameHe} — מטלת סיום בעבודה/פרויקט בלי מבחן סופי, לפי בחירתך`
        : `${nameHe} — מטלת סיום בעבודה/פרויקט בלי מבחן סופי (לפי נתון ההערכה), ולכן הועדף כברירת מחדל רכה; אפשר לבקש אחרת`;
    }
    if (type === 'final_exam') return `${nameHe} — ההערכה היא בחינה סופית לפי נתון ההערכה`;
    if (type === 'home_exam') return `${nameHe} — ההערכה היא בחינת בית לפי נתון ההערכה`;
    return `${nameHe} — אין נתון הערכה, ולכן לא הונח סוג ההערכה`;
  });
  return `${locale === 'en' ? 'Gateway courses' : 'שער רוח'}: ${parts.join('; ')}.`;
}
