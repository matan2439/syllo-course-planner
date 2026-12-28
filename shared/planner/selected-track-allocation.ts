/** Allocation of explicitly selected specializations from ONE elective pool.
 * Track membership is non-counting. A counted witness never uses a course twice.
 * No inferred choice, prerequisite approval, enrollment, or earned credit.
 */
export const SELECTED_TRACK_ALLOCATION_PARAMS = [
  'selected_track_count', 'courses_per_selected_track', 'track_members',
  'required_core_members', 'additional_elective_count',
  'minimum_total_semester_hours', 'minimum_track_semester_hours',
  'semester_hours_by_course',
] as const;

export interface SelectedTrackAllocation {
  selectedTrackIds: readonly string[];
  assignedCourseIdsByTrack: Readonly<Record<string, readonly string[]>>;
  additionalElectiveIds: readonly string[];
  semesterHoursByTrack: Readonly<Record<string, number>>;
  totalSemesterHours: number;
}

interface Params {
  selected_track_count: number;
  courses_per_selected_track: number;
  track_members: Record<string, string[]>;
  required_core_members: Record<string, string[]>;
  additional_elective_count: number;
  minimum_total_semester_hours: number;
  minimum_track_semester_hours: Record<string, number>;
  semester_hours_by_course: Record<string, number>;
}

const record = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === 'object' && !Array.isArray(x);
const nonempty = (x: unknown): x is string => typeof x === 'string' && !!x.trim();
const natural = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0;
const halfHours = (x: unknown): x is number =>
  typeof x === 'number' && Number.isFinite(x) && x > 0 && Number.isSafeInteger(x * 2);
const uniqueStrings = (x: unknown): x is string[] =>
  Array.isArray(x) && x.every(nonempty) && new Set(x).size === x.length;
const own = (obj: object, key: string) => Object.prototype.hasOwnProperty.call(obj, key);

export function parseSelectedTrackAllocation(
  courseIds: readonly string[], p: Readonly<Record<string, unknown>>,
): Params | undefined {
  const ids = new Set(courseIds);
  const members = p.track_members, core = p.required_core_members;
  const trackHours = p.minimum_track_semester_hours, hours = p.semester_hours_by_course;
  if (!ids.size || ids.size > 300 || ids.size !== courseIds.length || ![...ids].every(nonempty)
    || !natural(p.selected_track_count) || p.selected_track_count < 1 || p.selected_track_count > 8
    || !natural(p.courses_per_selected_track) || p.courses_per_selected_track < 1 || p.courses_per_selected_track > 12
    || !natural(p.additional_elective_count) || !halfHours(p.minimum_total_semester_hours)
    || !record(members) || !record(core) || !record(trackHours) || !record(hours)) return undefined;
  const keys = Object.keys(members);
  if (keys.length < p.selected_track_count || keys.some(k => !nonempty(k))
    || Object.keys(core).length !== keys.length
    || Object.keys(hours).length !== ids.size
    || Object.keys(hours).some(id => !ids.has(id) || !halfHours(hours[id]))
    || Object.keys(trackHours).some(k => !keys.includes(k) || !halfHours(trackHours[k]))) return undefined;
  const covered = new Set<string>();
  for (const k of keys) {
    const pool = members[k], required = core[k];
    if (!uniqueStrings(pool) || pool.length < p.courses_per_selected_track
      || pool.some(id => !ids.has(id))
      || !uniqueStrings(required) || !required.length || required.length > p.courses_per_selected_track
      || required.some(id => !pool.includes(id))) return undefined;
    pool.forEach(id => covered.add(id));
  }
  if (covered.size !== ids.size
    || p.selected_track_count * p.courses_per_selected_track + p.additional_elective_count > ids.size) return undefined;
  return p as unknown as Params;
}

type Result =
  | { status: 'pass'; explanation: string; trackAllocation: SelectedTrackAllocation }
  | { status: 'fail' | 'needs_review'; explanation: string };

export function evaluateSelectedTrackAllocation(
  courseIds: readonly string[], raw: Readonly<Record<string, unknown>>,
  selected: readonly string[], chosen: readonly string[] | undefined,
): Result {
  const parsed = parseSelectedTrackAllocation(courseIds, raw);
  const review = (explanation: string): Result => ({ status: 'needs_review', explanation: 'נדרשת בדיקה ידנית: ' + explanation });
  const fail = (explanation: string): Result => ({ status: 'fail', explanation });
  if (!parsed) return review('נתוני מסלולי הבחירה, החובה או שעות הסמסטר אינם שלמים.');
  const p: Params = parsed;
  const unknown = Object.keys(raw).filter(key => !(SELECTED_TRACK_ALLOCATION_PARAMS as readonly string[]).includes(key));
  if (unknown.length) return review('תנאים נוספים אינם נבדקים: ' + unknown.join(', '));
  if (!chosen?.length) return review('נדרשת בחירה מפורשת של מסלולי ההתמחות; אין להסיק אותה מבחירת קורסים.');
  if (!uniqueStrings(chosen) || chosen.length !== p.selected_track_count
    || chosen.some(k => !own(p.track_members, k))) {
    return fail('יש לבחור ' + p.selected_track_count + ' מסלולים שונים ומוכרים במפורש.');
  }
  const tracks = [...chosen].sort();
  const hours = (ids: readonly string[]) => ids.reduce((sum, id) => sum + p.semester_hours_by_course[id], 0);
  const ranked = (ids: readonly string[]) => [...ids].sort((a, b) =>
    p.semester_hours_by_course[b] - p.semester_hours_by_course[a] || a.localeCompare(b));
  const cores = new Set<string>();
  for (const track of tracks) {
    const required = p.required_core_members[track];
    if (required.some(id => cores.has(id))) return review('מסלולים נבחרים חולקים קורס חובה; נדרש בירור שיוך יחיד.');
    required.forEach(id => cores.add(id));
    const remaining = p.courses_per_selected_track - required.length;
    const candidates = p.track_members[track].filter(id => !required.includes(id));
    const maximum = hours([...required, ...ranked(candidates).slice(0, remaining)]);
    const minimum = p.minimum_track_semester_hours[track] ?? 0;
    if (maximum < minimum) return review(
      'מסלול ' + track + ': נדרשות ' + minimum + ' ש״ס אך ' + p.courses_per_selected_track +
      ' קורסים, כולל קורסי החובה, מאפשרים לכל היותר ' + maximum + ' ש״ס לפי הידיעון. נדרש בירור מול המקור.',
    );
  }
  const active = new Set(selected.filter(id => own(p.semester_hours_by_course, id)));
  const missingCore = [...cores].filter(id => !active.has(id));
  if (missingCore.length) return fail('חסרים קורסי חובה במסלולים שנבחרו: ' + missingCore.join(', '));
  const needed = tracks.length * p.courses_per_selected_track + p.additional_elective_count;
  if (active.size < needed) return fail('נבחרו ' + active.size + ' קורסי בחירה ייחודיים מתוך ' + needed + ' הנדרשים.');
  // Reserve each required core (even if shared by another track as an
  // optional elective). Exhaustively search disjoint slots within a safe
  // bound; an exhausted bound never produces an invented pass/fail.
  const used = new Set(cores);
  const assigned: Record<string, string[]> = {};
  const output: { witness?: SelectedTrackAllocation } = {};
  let steps = 0, budgetExceeded = false;
  const budget = 50_000;
  function search(trackIndex: number): void {
    if (output.witness || budgetExceeded) return;
    if (++steps > budget) { budgetExceeded = true; return; }
    if (trackIndex === tracks.length) {
      const extras = ranked([...active].filter(id => !used.has(id))).slice(0, p.additional_elective_count);
      if (extras.length !== p.additional_elective_count) return;
      const byTrack = Object.fromEntries(tracks.map(k => [k, hours(assigned[k])]));
      const total = Object.values(byTrack).reduce((a, b) => a + b, 0) + hours(extras);
      if (total < p.minimum_total_semester_hours) return;
      output.witness = {
        selectedTrackIds: tracks,
        assignedCourseIdsByTrack: Object.fromEntries(tracks.map(k => [k, [...assigned[k]].sort()])),
        additionalElectiveIds: extras,
        semesterHoursByTrack: byTrack,
        totalSemesterHours: total,
      };
      return;
    }
    const track = tracks[trackIndex], required = p.required_core_members[track];
    const candidates = ranked(p.track_members[track].filter(id => active.has(id) && !used.has(id)));
    const count = p.courses_per_selected_track - required.length;
    function choose(start: number, picked: string[]): void {
      if (output.witness || budgetExceeded) return;
      if (++steps > budget) { budgetExceeded = true; return; }
      if (picked.length === count) {
        const all = [...required, ...picked];
        if (hours(all) < (p.minimum_track_semester_hours[track] ?? 0)) return;
        assigned[track] = all;
        picked.forEach(id => used.add(id));
        search(trackIndex + 1);
        picked.forEach(id => used.delete(id));
        return;
      }
      for (let j = start; j <= candidates.length - (count - picked.length); j++) {
        choose(j + 1, [...picked, candidates[j]]);
        if (output.witness || budgetExceeded) return;
      }
    }
    choose(0, []);
  }
  search(0);
  const witness = output.witness;
  if (!witness) return budgetExceeded
    ? review('לא ניתן להכריע בשיוך מסלולים בגבול הבדיקה הבטוח.')
    : fail('לא נמצא שיוך של קורסי חובה ובחירה נפרדים למסלולים שנבחרו ולמכסת השעות, בלי לספור קורס פעמיים.');
  return { status: 'pass', explanation: 'נמצא שיוך של ' + needed + ' קורסי בחירה ייחודיים (' +
    witness.totalSemesterHours + ' ש״ס) למסלולים שנבחרו ולבחירה נוספת.', trackAllocation: witness };
}
