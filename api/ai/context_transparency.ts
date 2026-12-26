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
function courseListHe(ids: readonly string[]): string {
  return ids.length <= 4 ? ids.join(', ') : `${ids.length} קורסים`;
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
export function recordedContextLinesHe(before: ContextSnapshot, after: ContextSnapshot): string[] {
  const lines: string[] = [];
  const push = (line: string) => lines.push(line.slice(0, MAX_LINE_CHARS));

  // ── Academic status ──────────────────────────────────────────────────────
  const completedBefore = courseIdsOf(before.personalStatus?.completed);
  const completedAfter = courseIdsOf(after.personalStatus?.completed);
  const completed = diff(completedBefore, completedAfter);
  if (completed.added.length) push(`נרשם: השלמת ${courseListHe(completed.added)}`);
  if (completed.removed.length) push(`נרשם: בוטל רישום ההשלמה של ${courseListHe(completed.removed)}`);
  const knowledgeBefore = resolveCompletedCourseKnowledge(before.personalStatus).kind;
  const knowledgeAfter = resolveCompletedCourseKnowledge(after.personalStatus).kind;
  if (knowledgeBefore === 'unknown' && knowledgeAfter !== 'unknown' && !completed.added.length && !completed.removed.length) {
    push(completedAfter.length
      ? `נרשם: רשימת הקורסים שהושלמו אושרה (${completedAfter.length} קורסים)`
      : 'נרשם: לא הושלמו קורסים עד כה');
  }
  const creditBefore = knownCompletedHours(before.planContext);
  const creditAfter = knownCompletedHours(after.planContext);
  if (creditAfter !== undefined && creditAfter !== (creditBefore ?? 0)) {
    push(`נרשם: זיכוי השעות מקורסים שהושלמו עודכן ל־${creditAfter} שעות${creditBefore ? ` (היה ${creditBefore})` : ''} — לכן סך שעות התואר עשוי להשתנות`);
  }
  const current = diff(
    courseIdsOf(before.personalStatus?.currently_taking),
    courseIdsOf(after.personalStatus?.currently_taking),
  );
  if (current.added.length) push(`נרשם: לומד/ת כעת ${courseListHe(current.added)}`);
  if (current.removed.length) push(`נרשם: כבר לא לומד/ת כעת ${courseListHe(current.removed)}`);

  // ── Preferences ──────────────────────────────────────────────────────────
  const prefsBefore = before.preferences ?? {};
  const prefsAfter = after.preferences ?? {};
  const wanted = diff(courseIdsOf(prefsBefore.wanted_course_ids), courseIdsOf(prefsAfter.wanted_course_ids));
  if (wanted.added.length) push(`נרשם: העדפה לכלול את ${courseListHe(wanted.added)}`);
  if (wanted.removed.length) push(`נרשם: בוטלה ההעדפה לכלול את ${courseListHe(wanted.removed)}`);
  const avoided = diff(courseIdsOf(prefsBefore.disallowed_course_ids), courseIdsOf(prefsAfter.disallowed_course_ids));
  if (avoided.added.length) push(`נרשם: העדפה להימנע מ־${courseListHe(avoided.added)}`);
  if (avoided.removed.length) push(`נרשם: בוטלה ההעדפה להימנע מ־${courseListHe(avoided.removed)}`);
  if (!avoided.added.length && !avoided.removed.length
    && prefsBefore.disallowed_course_ids === undefined && Array.isArray(prefsAfter.disallowed_course_ids)
    && prefsAfter.disallowed_course_ids.length === 0) {
    push('נרשם: לא צוינו קורסים להימנע מהם');
  }
  if (typeof prefsAfter.max_weekly_hours === 'number' && prefsAfter.max_weekly_hours !== prefsBefore.max_weekly_hours) {
    push(`נרשם: מגבלת עומס של עד ${prefsAfter.max_weekly_hours} שעות שבועיות`);
  }
  const focusBefore = stringsOf(prefsBefore.focus_areas);
  const focusAfter = stringsOf(prefsAfter.focus_areas);
  if (JSON.stringify(focusBefore) !== JSON.stringify(focusAfter) && focusAfter.length) {
    push(`נרשם: תחומי עניין — ${focusAfter.map((area) => FOCUS_AREA_LABELS_HE[area] ?? area).join(', ')}`);
  }
  const freeBefore = stringsOf(prefsBefore.free_days);
  const freeAfter = stringsOf(prefsAfter.free_days);
  if (JSON.stringify(freeBefore) !== JSON.stringify(freeAfter)) {
    push(freeAfter.length ? `נרשם: ימים פנויים — ${freeAfter.join(', ')}` : 'נרשם: בוטלו הימים הפנויים');
  }
  const distribution = prefsAfter.__planner_distribution_policy;
  if (distribution !== prefsBefore.__planner_distribution_policy
    && (distribution === 'balanced' || distribution === 'compact')) {
    push(distribution === 'balanced'
      ? 'נרשם: העדפה לפיזור מאוזן של העומס בין הסמסטרים'
      : 'נרשם: העדפה לרכז את הלימודים בפחות סמסטרים');
  }
  // Any other user-facing preference key that changed gets one generic line —
  // the key name itself is internal and never shown.
  const namedKeys = new Set([
    'wanted_course_ids', 'disallowed_course_ids', 'max_weekly_hours', 'focus_areas', 'free_days',
  ]);
  const otherChanged = [...new Set([...Object.keys(prefsBefore), ...Object.keys(prefsAfter)])]
    .some((key) => !namedKeys.has(key) && !key.startsWith('__')
      && JSON.stringify(prefsBefore[key]) !== JSON.stringify(prefsAfter[key]));
  if (otherChanged) push('נרשם: עדכון העדפות התכנון');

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
      push(`נרשם: משקל ״${OBJECTIVE_LABELS_HE[id]}״ בתכנון עודכן ל־${Math.round(weight * 100)}%`);
    }
  }
  const directionLabels = (profile: JsonRecord): string[] => (Array.isArray(profile.directions)
    ? (profile.directions as Array<JsonRecord>).map((d) => d?.label_he).filter((l): l is string => typeof l === 'string' && l.trim().length > 0)
    : []);
  const directionsAfter = directionLabels(profileAfter);
  if (JSON.stringify(directionLabels(profileBefore)) !== JSON.stringify(directionsAfter) && directionsAfter.length) {
    push(`נרשם: כיוון התמחות — ${directionsAfter.join(', ')}`);
  }
  const marketAfter = profileAfter.market_preference;
  if (typeof marketAfter === 'string' && marketAfter !== profileBefore.market_preference
    && MARKET_PREFERENCE_LABELS_HE[marketAfter]) {
    push(`נרשם: שיקול שוק העבודה — ${MARKET_PREFERENCE_LABELS_HE[marketAfter]}`);
  }

  return [...new Set(lines)].slice(0, MAX_RECORDED_LINES);
}

/**
 * The explicit assumption behind a plan built without a confirmed
 * completed-course history. Undefined when the history is known (including
 * an explicit "none"), so a confirmed student is never nagged.
 */
export function unknownHistoryNoticeHe(personalStatus: JsonRecord | undefined): string | undefined {
  if (resolveCompletedCourseKnowledge(personalStatus).kind !== 'unknown') return undefined;
  const recorded = courseIdsOf(personalStatus?.completed).length;
  const assumption = recorded > 0
    ? `היסטוריית הקורסים שהושלמו ידועה רק חלקית (${recorded} קורסים רשומים כמושלמים, אך לא ידוע אם הרשימה מלאה), ולכן התכנון מניח שאין קורסים מושלמים נוספים מעבר לרשומים`
    : 'היסטוריית הקורסים שהושלמו עדיין לא ידועה לנו, ולכן התכנון מניח שלא הושלמו קורסים מעבר למה שכבר מופיע בלוח';
  return `שימו לב: ${assumption}. אם תשלימו את המידע, ייתכן שישתנו סך שעות התואר, בדיקת תנאי הקדם והקורסים שיוצעו.`;
}
