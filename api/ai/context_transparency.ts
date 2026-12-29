/**
 * context_transparency.ts — what the student is told about what a turn saved.
 *
 * Two benchmark gaps this closes:
 *  1. A turn could silently persist preferences / academic status
 *     (putAcademicContext, the planning-session profile) and the degree total
 *     would jump with no explanation. `recordedContextLinesHe` diffs the
 *     before/after state and names, in Hebrew, what was recorded.
 *  2. When the completed-course history is unknown (or only partly known),
 *     enforcement and proposals stayed silent about the assumption they rest
 *     on. `unknownHistoryNoticeHe` states it explicitly.
 *
 * Lines never expose internal keys: `__`-prefixed preference bookkeeping
 * (asked/answered counters) is skipped, with one deliberate exception — the
 * semester-distribution policy is a real student choice stored under an
 * internal key, so it is named by its effect.
 */
import type { AssistantLocale } from '../../shared/planner/conversation-wire';
import { resolveCompletedCourseKnowledge } from './academic_status_knowledge';

type JsonRecord = Record<string, unknown>;

const MAX_RECORDED_LINES = 8;
const MAX_LINE_CHARS = 300;

const FOCUS_AREA_LABELS_HE: Record<string, string> = {
  strength_analysis: 'אנליזות חוזק',
  finite_elements: 'אלמנטים סופיים',
  mechanical_design: 'תכן מכני',
  heat_transfer: 'מעבר חום',
  thermal_systems: 'מערכות תרמיות',
  fluids: 'מכניקת הזורמים',
  control_systems: 'בקרה',
  manufacturing: 'ייצור',
  materials: 'חומרים',
  biomechanics: 'ביומכניקה',
  energy: 'אנרגיה',
  robotics: 'רובוטיקה',
  general: 'כללי',
  communications: 'תקשורת',
  signal_processing: 'עיבוד אותות',
  ml_ai: 'למידת מכונה ובינה מלאכותית',
  circuits_electronics: 'מעגלים ואלקטרוניקה',
  electromagnetics: 'אלקטרומגנטיות',
  vlsi: 'VLSI',
  optics_photonics: 'אופטיקה ופוטוניקה',
  bioelectronics: 'ביו־אלקטרוניקה',
  quantum_engineering: 'הנדסה קוונטית',
  energy_power: 'אנרגיה והספק',
  computer_systems: 'מערכות מחשב',
  algorithms: 'אלגוריתמים',
  data_structures: 'מבני נתונים',
  theory_of_computation: 'מודלים חישוביים ותאוריה',
  software_engineering: 'הנדסת תוכנה',
  compilers: 'קומפילציה',
  mathematics: 'מתמטיקה',
  probability_statistics: 'הסתברות וסטטיסטיקה',
};

const OBJECTIVE_LABELS_HE: Record<string, string> = {
  specialization: 'התמחות',
  degree_progress: 'התקדמות בתואר',
  load_balance: 'איזון עומס',
  campus_days: 'ימי הגעה לקמפוס',
  free_days: 'ימים פנויים',
  grade_average: 'ממוצע ציונים',
  market_demand: 'ביקוש בשוק העבודה',
};

const MARKET_PREFERENCE_LABELS_HE: Record<string, string> = {
  open_jobs: 'משרות פתוחות',
  salary: 'שכר',
  both: 'משרות פתוחות ושכר',
  none: 'בלי שיקול שוק עבודה',
};

const FOCUS_AREA_LABELS_EN: Record<string, string> = {
  strength_analysis: 'Strength analysis', finite_elements: 'Finite elements', mechanical_design: 'Mechanical design',
  heat_transfer: 'Heat transfer', thermal_systems: 'Thermal systems', fluids: 'Fluid mechanics',
  control_systems: 'Control systems', manufacturing: 'Manufacturing', materials: 'Materials',
  biomechanics: 'Biomechanics', energy: 'Energy', robotics: 'Robotics', general: 'General',
  communications: 'Communications', signal_processing: 'Signal processing', ml_ai: 'Machine learning and AI',
  circuits_electronics: 'Circuits and electronics', electromagnetics: 'Electromagnetics', vlsi: 'VLSI',
  optics_photonics: 'Optics and photonics', bioelectronics: 'Bioelectronics', quantum_engineering: 'Quantum engineering',
  energy_power: 'Energy and power', computer_systems: 'Computer systems', algorithms: 'Algorithms',
  data_structures: 'Data structures', theory_of_computation: 'Theory of computation',
  software_engineering: 'Software engineering', compilers: 'Compilers', mathematics: 'Mathematics',
  probability_statistics: 'Probability and statistics',
};
const OBJECTIVE_LABELS_EN: Record<string, string> = {
  specialization: 'Specialization', degree_progress: 'Degree progress', load_balance: 'Load balance',
  campus_days: 'Campus days', free_days: 'Free days', grade_average: 'Grade average', market_demand: 'Labor-market demand',
};
const MARKET_PREFERENCE_LABELS_EN: Record<string, string> = {
  open_jobs: 'Open jobs', salary: 'Salary', both: 'Open jobs and salary', none: 'No labor-market preference',
};
const DAY_LABELS_EN: Record<string,string> = { א: 'Sunday', ב: 'Monday', ג: 'Tuesday', ד: 'Wednesday', ה: 'Thursday', ו: 'Friday', ש: 'Saturday' };

function courseIdsOf(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const ids: string[] = [];
  for (const item of value) {
    const id = typeof item === 'string' ? item : (item as { course_id?: unknown } | null)?.course_id;
    if (typeof id === 'string' && id.trim() && !ids.includes(id.trim())) ids.push(id.trim());
  }
  return ids;
}

function stringsOf(value: unknown): string[] {
  return Array.isArray(value)
    ? [...new Set(value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0))]
    : [];
}

/** Few courses are named (the UI expands ids to names); many are counted. */
function courseListHe(ids: readonly string[], locale: AssistantLocale): string {
  return ids.length <= 4 ? ids.join(', ') : locale === 'en' ? `${ids.length} courses` : `${ids.length} קורסים`;
}

function diff(before: readonly string[], after: readonly string[]): { added: string[]; removed: string[] } {
  return {
    added: after.filter((id) => !before.includes(id)),
    removed: before.filter((id) => !after.includes(id)),
  };
}

function knownCompletedHours(planContext: JsonRecord | undefined): number | undefined {
  const progress = (planContext?.total_hours_progress ?? {}) as JsonRecord;
  return typeof progress.known_completed_hours === 'number' ? progress.known_completed_hours : undefined;
}

export interface ContextSnapshot {
  personalStatus?: JsonRecord;
  preferences?: JsonRecord;
  planContext?: JsonRecord;
  /** The planning-session profile (priorities, directions, market preference). */
  profile?: JsonRecord;
}

/**
 * Short Hebrew lines naming what changed between two snapshots of the
 * student's saved context — empty when nothing user-meaningful changed.
 * Every line starts with "נרשם:" so the UI can render them as receipts.
 */
export function recordedContextLinesHe(before: ContextSnapshot, after: ContextSnapshot, locale: AssistantLocale = 'he'): string[] {
  const t = (he: string, en: string) => locale === 'en' ? en : he;
  const original = (value: string) => /[א-ת]/.test(value) ? `Original: ${value}` : value;
  const lines: string[] = [];
  const push = (line: string) => lines.push(line.slice(0, MAX_LINE_CHARS));

  // ── Academic status ──────────────────────────────────────────────────────
  const completedBefore = courseIdsOf(before.personalStatus?.completed);
  const completedAfter = courseIdsOf(after.personalStatus?.completed);
  const completed = diff(completedBefore, completedAfter);
  if (completed.added.length) push(t(`נרשם: השלמת ${courseListHe(completed.added, locale)}`, `Recorded: Completed ${courseListHe(completed.added, locale)}`));
  if (completed.removed.length) push(t(`נרשם: בוטל רישום ההשלמה של ${courseListHe(completed.removed, locale)}`, `Recorded: Removed completion of ${courseListHe(completed.removed, locale)}`));
  const knowledgeBefore = resolveCompletedCourseKnowledge(before.personalStatus).kind;
  const knowledgeAfter = resolveCompletedCourseKnowledge(after.personalStatus).kind;
  if (knowledgeBefore === 'unknown' && knowledgeAfter !== 'unknown' && !completed.added.length && !completed.removed.length) {
    push(completedAfter.length
      ? t(`נרשם: רשימת הקורסים שהושלמו אושרה (${completedAfter.length} קורסים)`, `Recorded: Completed-course list confirmed (${completedAfter.length} courses)`)
      : t('נרשם: לא הושלמו קורסים עד כה', 'Recorded: No completed courses yet'));
  }
  const creditBefore = knownCompletedHours(before.planContext);
  const creditAfter = knownCompletedHours(after.planContext);
  if (creditAfter !== undefined && creditAfter !== (creditBefore ?? 0)) {
    push(t(`נרשם: זיכוי השעות מקורסים שהושלמו עודכן ל־${creditAfter} שעות${creditBefore ? ` (היה ${creditBefore})` : ''} — לכן סך שעות התואר עשוי להשתנות`, `Recorded: Completed-course credit updated to ${creditAfter} hours${creditBefore ? ` (was ${creditBefore})` : ''}; total degree hours may change`));
  }
  const current = diff(
    courseIdsOf(before.personalStatus?.currently_taking),
    courseIdsOf(after.personalStatus?.currently_taking),
  );
  if (current.added.length) push(t(`נרשם: לומד/ת כעת ${courseListHe(current.added, locale)}`, `Recorded: Currently taking ${courseListHe(current.added, locale)}`));
  if (current.removed.length) push(t(`נרשם: כבר לא לומד/ת כעת ${courseListHe(current.removed, locale)}`, `Recorded: No longer taking ${courseListHe(current.removed, locale)}`));

  // ── Preferences ──────────────────────────────────────────────────────────
  const prefsBefore = before.preferences ?? {};
  const prefsAfter = after.preferences ?? {};
  const wanted = diff(courseIdsOf(prefsBefore.wanted_course_ids), courseIdsOf(prefsAfter.wanted_course_ids));
  if (wanted.added.length) push(t(`נרשם: העדפה לכלול את ${courseListHe(wanted.added, locale)}`, `Recorded: Prefer to include ${courseListHe(wanted.added, locale)}`));
  if (wanted.removed.length) push(t(`נרשם: בוטלה ההעדפה לכלול את ${courseListHe(wanted.removed, locale)}`, `Recorded: Removed preference to include ${courseListHe(wanted.removed, locale)}`));
  const avoided = diff(courseIdsOf(prefsBefore.disallowed_course_ids), courseIdsOf(prefsAfter.disallowed_course_ids));
  if (avoided.added.length) push(t(`נרשם: העדפה להימנע מ־${courseListHe(avoided.added, locale)}`, `Recorded: Prefer to avoid ${courseListHe(avoided.added, locale)}`));
  if (avoided.removed.length) push(t(`נרשם: בוטלה ההעדפה להימנע מ־${courseListHe(avoided.removed, locale)}`, `Recorded: Removed preference to avoid ${courseListHe(avoided.removed, locale)}`));
  if (!avoided.added.length && !avoided.removed.length
    && prefsBefore.disallowed_course_ids === undefined && Array.isArray(prefsAfter.disallowed_course_ids)
    && prefsAfter.disallowed_course_ids.length === 0) {
    push(t('נרשם: לא צוינו קורסים להימנע מהם', 'Recorded: No courses to avoid'));
  }
  if (typeof prefsAfter.max_weekly_hours === 'number' && prefsAfter.max_weekly_hours !== prefsBefore.max_weekly_hours) {
    push(t(`נרשם: מגבלת עומס של עד ${prefsAfter.max_weekly_hours} שעות שבועיות`, `Recorded: Weekly limit of ${prefsAfter.max_weekly_hours} hours`));
  }
  const focusBefore = stringsOf(prefsBefore.focus_areas);
  const focusAfter = stringsOf(prefsAfter.focus_areas);
  if (JSON.stringify(focusBefore) !== JSON.stringify(focusAfter) && focusAfter.length) {
    push(t(`נרשם: תחומי עניין — ${focusAfter.map((area) => FOCUS_AREA_LABELS_HE[area] ?? area).join(', ')}`, `Recorded: Interests — ${focusAfter.map((area) => original(FOCUS_AREA_LABELS_EN[area] ?? area)).join(', ')}`));
  }
  const freeBefore = stringsOf(prefsBefore.free_days);
  const freeAfter = stringsOf(prefsAfter.free_days);
  if (JSON.stringify(freeBefore) !== JSON.stringify(freeAfter)) {
    push(freeAfter.length ? t(`נרשם: ימים פנויים — ${freeAfter.join(', ')}`, `Recorded: Free days — ${freeAfter.map((day) => DAY_LABELS_EN[day] ?? original(day)).join(', ')}`) : t('נרשם: בוטלו הימים הפנויים', 'Recorded: Free days cleared'));
  }
  const distribution = prefsAfter.__planner_distribution_policy;
  if (distribution !== prefsBefore.__planner_distribution_policy
    && (distribution === 'balanced' || distribution === 'compact')) {
    push(distribution === 'balanced'
      ? t('נרשם: העדפה לפיזור מאוזן של העומס בין הסמסטרים', 'Recorded: Prefer balanced semester workloads')
      : t('נרשם: העדפה לרכז את הלימודים בפחות סמסטרים', 'Recorded: Prefer fewer semesters'));
  }
  // Any other user-facing preference key that changed gets one generic line —
  // the key name itself is internal and never shown.
  const namedKeys = new Set([
    'wanted_course_ids', 'disallowed_course_ids', 'max_weekly_hours', 'focus_areas', 'free_days',
  ]);
  const otherChanged = [...new Set([...Object.keys(prefsBefore), ...Object.keys(prefsAfter)])]
    .some((key) => !namedKeys.has(key) && !key.startsWith('__')
      && JSON.stringify(prefsBefore[key]) !== JSON.stringify(prefsAfter[key]));
  if (otherChanged) push(t('נרשם: עדכון העדפות התכנון', 'Recorded: Updated planning preferences'));

  // ── Planning-session profile ─────────────────────────────────────────────
  const profileBefore = before.profile ?? {};
  const profileAfter = after.profile ?? {};
  const weightOf = (profile: JsonRecord, id: string): number | undefined => {
    const objectives = Array.isArray(profile.objectives) ? profile.objectives as Array<JsonRecord> : [];
    const found = objectives.find((objective) => objective?.id === id);
    return typeof found?.weight === 'number' ? found.weight : undefined;
  };
  for (const id of Object.keys(OBJECTIVE_LABELS_HE)) {
    const weight = weightOf(profileAfter, id);
    if (weight !== undefined && weight !== weightOf(profileBefore, id)) {
      push(t(`נרשם: משקל ״${OBJECTIVE_LABELS_HE[id]}״ בתכנון עודכן ל־${Math.round(weight * 100)}%`, `Recorded: "${OBJECTIVE_LABELS_EN[id]}" planning weight updated to ${Math.round(weight * 100)}%`));
    }
  }
  const directionLabels = (profile: JsonRecord): string[] => (Array.isArray(profile.directions)
    ? (profile.directions as Array<JsonRecord>).map((d) => d?.label_he).filter((l): l is string => typeof l === 'string' && l.trim().length > 0)
    : []);
  const directionsAfter = directionLabels(profileAfter);
  if (JSON.stringify(directionLabels(profileBefore)) !== JSON.stringify(directionsAfter) && directionsAfter.length) {
    push(t(`נרשם: כיוון התמחות — ${directionsAfter.join(', ')}`, `Recorded: Specialization direction — ${directionsAfter.map(original).join(', ')}`));
  }
  const marketAfter = profileAfter.market_preference;
  if (typeof marketAfter === 'string' && marketAfter !== profileBefore.market_preference
    && MARKET_PREFERENCE_LABELS_HE[marketAfter]) {
    push(t(`נרשם: שיקול שוק העבודה — ${MARKET_PREFERENCE_LABELS_HE[marketAfter]}`, `Recorded: Labor-market preference — ${MARKET_PREFERENCE_LABELS_EN[marketAfter]}`));
  }

  return [...new Set(lines)].slice(0, MAX_RECORDED_LINES);
}

/**
 * The explicit assumption behind a plan built without a confirmed
 * completed-course history. Undefined when the history is known (including
 * an explicit "none"), so a confirmed student is never nagged.
 */
export function unknownHistoryNoticeHe(personalStatus: JsonRecord | undefined, locale: AssistantLocale = 'he'): string | undefined {
  if (resolveCompletedCourseKnowledge(personalStatus).kind !== 'unknown') return undefined;
  const recorded = courseIdsOf(personalStatus?.completed).length;
  if (locale === 'en') {
    const assumption = recorded > 0
      ? `Completed-course history is only partly known (${recorded} courses recorded as completed, but the list is unconfirmed), so planning assumes no additional completions`
      : 'Completed-course history is unknown, so planning assumes no completions beyond the board';
    return `Note: ${assumption}. Completing this information may change degree hours, prerequisite checks, and suggested courses.`;
  }
  const assumption = recorded > 0
    ? `היסטוריית הקורסים שהושלמו ידועה רק חלקית (${recorded} קורסים רשומים כמושלמים, אך לא ידוע אם הרשימה מלאה), ולכן התכנון מניח שאין קורסים מושלמים נוספים מעבר לרשומים`
    : 'היסטוריית הקורסים שהושלמו עדיין לא ידועה לנו, ולכן התכנון מניח שלא הושלמו קורסים מעבר למה שכבר מופיע בלוח';
  return `שימו לב: ${assumption}. אם תשלימו את המידע, ייתכן שישתנו סך שעות התואר, בדיקת תנאי הקדם והקורסים שיוצעו.`;
}
