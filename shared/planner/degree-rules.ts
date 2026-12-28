import { evaluateSelectedTrackAllocation, type SelectedTrackAllocation } from './selected-track-allocation';

/** Pure, bounded evaluation of DegreeSpec.course_rules, usable by browser and server.
 * Only structured params are interpreted; notes and enforced_by are not evidence.
 */
export interface DegreeRule {
  readonly rule_id: string;
  readonly kind: string;
  readonly course_ids: readonly string[];
  readonly params?: Readonly<Record<string, unknown>>;
  /** Where enforcement honestly lives today ('board' | 'evaluator' |
   * 'none', validated by degree-rule-schema); not evidence for evaluation. */
  readonly enforced_by?: string;
}

export type DegreeRuleStatus = 'pass' | 'fail' | 'needs_review';

export interface DegreeRuleResult {
  readonly rule_id: string;
  readonly status: DegreeRuleStatus;
  readonly explanation: string;
  readonly trackAllocation?: SelectedTrackAllocation;
}

export interface DegreeRulePlacement {
  readonly courseId: string;
  /** Positive study-semester ordinal, or year_N_semester_a/b. Never A/B parity. */
  readonly semesterId: string | number;
}

export interface DegreeRuleContext {
  /** Reported external identities may trigger an exclusion, never earn credit. */
  readonly exclusionCourseIds?: Iterable<string>;
  readonly placements?: readonly DegreeRulePlacement[];
  /** Exact spec ids; no fuzzy matching, aliases, or inferred equivalences. */
  readonly completedCourseIds?: Iterable<string>;
  readonly currentCourseIds?: Iterable<string>;
  /** Explicit student choice only; preferences never imply it. */
  readonly selectedDegreeTrackIds?: readonly string[];
}

const positiveInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const nonnegativeInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const courseId = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;
const integerList = (value: unknown): value is number[] =>
  Array.isArray(value) && value.length > 0 && value.every(positiveInteger);

function semesterOrdinal(value: string | number): number | undefined {
  if (typeof value === 'number') return positiveInteger(value) ? value : undefined;
  const match = /^year_([1-9]\d*)_semester_([ab])$/.exec(value);
  if (!match) return undefined;
  const ordinal = 2 * Number(match[1]) - (match[2] === 'a' ? 1 : 0);
  return positiveInteger(ordinal) ? ordinal : undefined;
}

/** Maximum bipartite matching: each course and each category may be used once.
 * An augmenting path can move a shared course to another category, avoiding the
 * false negatives of greedy assignment and false positives of category union.
 */
function matchedCategoryAssignments(courses: readonly string[], categories: readonly Set<string>[]): Map<number, string> {
  const owner = new Map<number, string>();
  function assign(id: string, visited: Set<number>): boolean {
    for (let index = 0; index < categories.length; index++) {
      if (!categories[index].has(id) || visited.has(index)) continue;
      visited.add(index);
      const previous = owner.get(index);
      if (previous === undefined || assign(previous, visited)) {
        owner.set(index, id);
        return true;
      }
    }
    return false;
  }
  for (const id of courses) assign(id, new Set());
  return owner;
}

/** Evaluate the current plan plus completed/current courses, not graduation or
 * registration eligibility. Missing required category counts fail even for a
 * partial plan. Optional timing/exclusion rules do not require taking a course.
 * Unknown params prevent pass; a definite supported violation still fails.
 * A `distinct_categories` rule with `same_track_requires_third_lab` (the EE
 * advanced-labs rule) is data, not a special case: both recorded routes —
 * the minimum from distinct categories, or same-category courses plus one
 * more from another category — reduce to the same minimum-plus-matching
 * check, so either route passes and a selection short of it fails with the
 * remedy named. Passing certifies only this rule; when more than the
 * minimum is selected and `third_lab_counts_toward_theory_credits` is
 * false, the explanation states that theory-credit accounting for the
 * extra course is not certified here (that allocation stays undecided).
 *
 * Generic branches added for `annual`, `study_duration`, `load_limit` and
 * `cohort_restriction` interpret only the params declared in
 * degree-rule-schema.ts (SUPPORTED_RULE_PARAMS). Conditions the context
 * cannot evidence — an extension approval, a full-load baseline, a course's
 * level, a student's cohort, average or recommended-plan completion — stay
 * needs_review; they are never invented, and a nominal duration exceeded
 * is advisory (needs_review), not a failure, because an approved extension
 * may cover it. Only a hard `max_semesters` cap fails. A cohort course
 * placed outside an explicit `semesters`/`years` window in its params is a
 * definite failure; an unselected cohort course passes, because the
 * restriction does not apply to a course that was not taken. The same
 * holds for personal eligibility recorded on a `year_restriction`
 * (`min_average`, `admission_interview` — EE 0509-4010, year 4 only with
 * an average of 85+ after an admission interview): timing can fail, a
 * selected course inside the window stays needs_review naming the missing
 * evidence, and an unselected course passes.
 *
 * `equivalent_to` states that the listed courses are the same course under
 * different numbers (e.g. ME 0542-1510 ≡ 0509-1510): selecting two of them
 * together double-counts one course and fails; selecting at most one
 * passes. It grants no credit and infers no equivalence beyond the list.
 *
 * `language_requirement` has an explanatory branch only: the context carries
 * no language-of-instruction data for any course, so it can never pass or
 * fail honestly. It stays out of EVALUATED_DEGREE_RULE_KINDS (which means
 * "can pass or fail") and always returns a structured needs_review naming
 * what is required and what evidence is missing, instead of the generic
 * unsupported-kind message. The same holds for the other three kinds with
 * no pass/fail evaluator — `prerequisite_substitute` (no prerequisite
 * graph, substitute recognition, or category-quota accounting in the
 * context), `general_requirement_exemption` (no program/cluster membership
 * or granted-exemption model) and `prerequisite_policy` (no prerequisite
 * graph, attendance/exam-eligibility, student-status or conditional-
 * approval model): each explains its recorded params in needs_review and
 * never fabricates a pass, a fail, an approval or an exemption.
 */
export function evaluateDegreeRules(
  rules: readonly DegreeRule[],
  context: DegreeRuleContext = {},
): DegreeRuleResult[] {
  const placements = context.placements ?? [];
  const exclusionIds = new Set(context.exclusionCourseIds ?? []);
  const selected = new Set<string>();
  for (const ids of [context.completedCourseIds ?? [], context.currentCourseIds ?? []]) {
    for (const id of ids) if (courseId(id)) selected.add(id);
  }
  const placementSemesters = new Map<string, Array<number | undefined>>();
  for (const placement of placements) {
    if (!courseId(placement.courseId)) continue;
    selected.add(placement.courseId);
    const semesters = placementSemesters.get(placement.courseId) ?? [];
    semesters.push(semesterOrdinal(placement.semesterId));
    placementSemesters.set(placement.courseId, semesters);
  }

  return rules.map(rule => {
    const result = (status: DegreeRuleStatus, explanation: string): DegreeRuleResult =>
      ({ rule_id: rule.rule_id, status, explanation });
    const review = (reason: string) => result('needs_review', `נדרשת בדיקה ידנית: ${reason}`);
    const params = rule.params ?? {};
    const ids = new Set(rule.course_ids);
    const active = [...ids].filter(id => selected.has(id) ||
      ((rule.kind === 'mutually_exclusive' || rule.kind === 'equivalent_to') && exclusionIds.has(id)));
    const unknownParams = (supported: readonly string[]) =>
      Object.keys(params).filter(key => !supported.includes(key));
    const finish = (explanation: string, supported: readonly string[]) => {
      const unknown = unknownParams(supported);
      return unknown.length
        ? review(`תנאים נוספים אינם נבדקים (${unknown.join(', ')}). ${explanation}`)
        : result('pass', explanation);
    };

    switch (rule.kind) {
      case 'mutually_exclusive': {
        if (ids.size < 2 || ids.size !== rule.course_ids.length || ![...ids].every(courseId)) {
          return review('רשימת החפיפות חסרה או כוללת הפניה עצמית; לא ניתן לזהות שני קורסים נפרדים.');
        }
        if (active.length > 1) {
          return result('fail', `נבחרו קורסים חופפים שאין ללמוד יחד: ${active.join(', ')}.`);
        }
        return finish('לא נבחרו יחד קורסים חופפים מתוך הכלל.', []);
      }
      case 'equivalent_to': {
        if (ids.size < 2 || ids.size !== rule.course_ids.length || ![...ids].every(courseId)) {
          return review('רשימת הקורסים השקולים חסרה או כוללת הפניה עצמית; לא ניתן לזהות שני קורסים נפרדים.');
        }
        if (active.length > 1) {
          return result('fail', `נבחרו יחד קורסים שקולים, שהם אותו קורס במספרים שונים ואין לספור אותם פעמיים: ${active.join(', ')}.`);
        }
        return finish('לא נבחרו יחד קורסים שקולים מתוך הכלל.', []);
      }
      case 'selected_track_allocation': {
        return { rule_id: rule.rule_id, ...evaluateSelectedTrackAllocation(rule.course_ids, params, active, context.selectedDegreeTrackIds) };
      }
      case 'distinct_categories': {
        // The same-category alternative (EE labs: both labs in one track
        // require a third lab in another track) needs no separate branch:
        // it is satisfied exactly when the minimum count and the distinct-
        // category matching below are both met, and unsatisfied otherwise.
        const sameTrackAlternative = params.same_track_requires_third_lab;
        const extraCountsTowardTheory = params.third_lab_counts_toward_theory_credits;
        if ((sameTrackAlternative !== undefined && typeof sameTrackAlternative !== 'boolean') ||
            (extraCountsTowardTheory !== undefined && typeof extraCountsTowardTheory !== 'boolean')) {
          return review('חריג הקורס הנוסף מאותה קטגוריה אינו מוגדר כערך בוליאני תקין.');
        }
        const minimum = params.min_courses;
        const distinct = params.min_distinct_categories;
        const members = params.category_members;
        if (!ids.size || ![...ids].every(courseId) || !nonnegativeInteger(minimum) ||
            !nonnegativeInteger(distinct) || !members || typeof members !== 'object' || Array.isArray(members)) {
          return review('חסרים נתוני ספירה או שיוך תקינים לקטגוריות.');
        }
        const categories: Set<string>[] = [];
        for (const [category, courses] of Object.entries(members)) {
          if (!category.trim() || !Array.isArray(courses) || !courses.every(id => courseId(id) && ids.has(id))) {
            return review('שיוך הקורסים לקטגוריות אינו תקין או חורג מרשימת הקורסים של הכלל.');
          }
          categories.push(new Set(courses));
        }
        if (!categories.length || [...ids].some(id => !categories.some(category => category.has(id)))) {
          return review('שיוך הקורסים לקטגוריות חסר.');
        }
        // Explicit source-review mode is a diagnostic only. It deliberately
        // remains unmodeled for release: neither a shortfall nor a matching
        // over a partial source pool certifies eligibility or completion.
        if ('review_only_reason' in params || 'review_excluded_course_ids' in params) {
          const reason = params.review_only_reason;
          const excluded = params.review_excluded_course_ids;
          if (typeof reason !== 'string' || !reason.trim() || !Array.isArray(excluded)
              || !excluded.every(id => courseId(id) && ids.has(id))) {
            return review('חסרים נתוני מקור לבדיקת השיוך בלבד.');
          }
          const candidates = active.filter(id => !excluded.includes(id));
          const assignment = matchedCategoryAssignments(candidates, categories);
          const names = Object.keys(members);
          const pairs = [...assignment.entries()].sort(([a], [b]) => a - b)
            .map(([index, id]) => `${id} → ${names[index]}`).join(', ');
          return review(`${reason} התאמת מועמדים בלבד: ${assignment.size}/${distinct} מסלולים נפרדים, ${candidates.length}/${minimum} קורסים ייחודיים עם היצע מאומת.` +
            (pairs ? ` זוגות אפשריים (לא הקצאה): ${pairs}.` : ''));
        }
        const matched = matchedCategoryAssignments(active, categories).size;
        const explanation = `נבחרו ${active.length} קורסים ייחודיים מתוך ${minimum} נדרשים; ` +
          `ניתן לשייך קורסים נפרדים ל־${matched} קטגוריות מתוך ${distinct} נדרשות.`;
        if (active.length < minimum || matched < distinct) {
          const remedy = sameTrackAlternative === true && active.length >= minimum
            ? ' לפי הכלל, בחירה מאותה קטגוריה מחייבת קורס נוסף מקטגוריה אחרת.'
            : '';
          return result('fail', explanation + remedy);
        }
        const theoryCaveat = extraCountsTowardTheory === false && active.length > minimum
          ? ' הערכת כלל זה אינה מאשרת שיוך נק"ז תאורטי של קורס נוסף מעבר למינימום.'
          : '';
        return finish(explanation + theoryCaveat, [
          'min_courses', 'min_distinct_categories', 'category_members',
          'same_track_requires_third_lab', 'third_lab_counts_toward_theory_credits',
        ]);
      }
      case 'year_restriction':
      case 'offering_window': {
        if (!ids.size || ![...ids].every(courseId)) return review('כלל הזמן אינו מגדיר רשימת קורסים תקינה.');
        const yearRule = rule.kind === 'year_restriction';
        const years = params.years;
        const from = params.from_semester;
        const semesters = params.semesters;
        // Personal eligibility recorded on a year rule (EE 0509-4010: an
        // average of 85+ and an admission interview) is recognized like the
        // cohort_restriction conditions: the timing window can fail
        // definitely, a selected course inside it stays needs_review naming
        // the missing evidence, and an unselected course passes.
        const minAverage = yearRule ? params.min_average : undefined;
        const admissionInterview = yearRule ? params.admission_interview : undefined;
        if (yearRule
          ? ((years === undefined && from === undefined) ||
             (years !== undefined && !integerList(years)) || (from !== undefined && !positiveInteger(from)) ||
             (minAverage !== undefined &&
              !(typeof minAverage === 'number' && Number.isFinite(minAverage) && minAverage > 0)) ||
             (admissionInterview !== undefined && admissionInterview !== true))
          : !integerList(semesters)) {
          return review('מגבלת הזמן חסרה או אינה משתמשת במספרי שנים וסמסטרים תקינים.');
        }
        const cap = !yearRule ? params.max_courses : undefined;
        if (cap !== undefined && !nonnegativeInteger(cap)) return review('מגבלת מספר הקורסים אינה תקינה.');
        if (typeof cap === 'number' && active.length > cap) {
          return result('fail', `נבחרו ${active.length} קורסים מתוך הכלל; מותר לכל היותר ${cap}.`);
        }
        let missingEvidence = false;
        for (const id of active) {
          const evidence = placementSemesters.get(id);
          if (!evidence) { missingEvidence = true; continue; }
          for (const ordinal of evidence) {
            if (ordinal === undefined) { missingEvidence = true; continue; }
            const violates = yearRule
              ? ((Array.isArray(years) && !years.includes(Math.ceil(ordinal / 2))) ||
                 (typeof from === 'number' && ordinal < from))
              : !(semesters as number[]).includes(ordinal);
            if (violates) return result('fail', `הקורס ${id} משובץ בסמסטר ${ordinal}, בניגוד למגבלת הזמן של הכלל.`);
          }
        }
        if (missingEvidence) return review('לחלק מהקורסים אין סמסטר לימודים מזוהה; מצב הושלם או נלמד כעת לבדו אינו מעיד על המועד.');
        if (yearRule && active.length &&
            (minAverage !== undefined || admissionInterview !== undefined)) {
          const missing: string[] = [];
          if (minAverage !== undefined) missing.push(`ממוצע של ${String(minAverage)} לפחות`);
          if (admissionInterview !== undefined) missing.push('ראיון קבלה');
          const unknown = unknownParams(
            ['years', 'from_semester', 'min_average', 'admission_interview']);
          if (unknown.length) missing.push(`תנאים נוספים שאינם נבדקים (${unknown.join(', ')})`);
          return review('השיבוצים שנבדקו עומדים במגבלת הזמן, אך בהערכה אין נתון ' +
            `לאימות תנאי הזכאות האישיים: ${missing.join('; ')}.`);
        }
        return finish(
          active.length ? 'כל השיבוצים שנבדקו עומדים במגבלת הזמן.' : 'לא נבחרו קורסים שעליהם חלה מגבלת הזמן.',
          yearRule
            ? ['years', 'from_semester', 'min_average', 'admission_interview']
            : ['semesters', 'max_courses'],
        );
      }
      case 'same_semester': {
        // A simultaneous-course rule is stronger than an ordinary corequisite,
        // which can also be satisfied in an earlier term. Check actual planned
        // placements, never infer historical dates or the student's assigned cohort.
        const semesters = params.semesters;
        if (ids.size < 2 || ids.size !== rule.course_ids.length || ![...ids].every(courseId) ||
            !integerList(semesters) || new Set(semesters).size !== semesters.length) {
          return review('כלל לימוד במקביל אינו מגדיר קורסים נפרדים וסמסטרים מותרים תקינים.');
        }
        if (!active.length) return finish('לא נבחרו קורסים מקבוצת הלימוד במקביל.', ['semesters']);
        const known = new Set<number>();
        let incomplete = active.length !== ids.size;
        for (const id of active) {
          const evidence = placementSemesters.get(id);
          if (!evidence?.length || evidence.some(value => value === undefined)) incomplete = true;
          for (const ordinal of evidence ?? []) {
            if (ordinal === undefined) continue;
            if (!semesters.includes(ordinal)) {
              return result('fail', `הקורס ${id} משובץ בסמסטר ${ordinal}, מחוץ לסמסטרים המותרים ללימוד יחד.`);
            }
            known.add(ordinal);
          }
        }
        if (known.size > 1) return result('fail', `יש לשבץ את הקורסים ${[...ids].join(', ')} יחד באותו סמסטר.`);
        if (incomplete) return review('אין שיבוץ מזוהה לכל הקורסים בקבוצת הלימוד במקביל; אין להסיק שסמסטרי הלימוד זהים.');
        return finish('כל הקורסים משובצים יחד באותו סמסטר מותר; אין בכך אישור לשיוך למחזור.', ['semesters']);
      }
      case 'annual': {
        // An annual course occupies every semester of its span together
        // (params.semesters, e.g. ME 0542-3792 in study semesters 5 and 6).
        // A partial span is a definite violation; a selected course with no
        // placement evidence cannot be certified either way.
        const span = params.semesters;
        const sorted = integerList(span) ? [...span].sort((a, b) => a - b) : [];
        if (!ids.size || ids.size !== rule.course_ids.length || ![...ids].every(courseId) ||
            sorted.length < 2 || new Set(sorted).size !== sorted.length ||
            sorted.some((semester, index) => index > 0 && semester !== sorted[index - 1] + 1)) {
          return review('כלל קורס שנתי אינו מגדיר קורסים ורצף סמסטרים שנתי תקין.');
        }
        const spanSet = new Set(sorted);
        let missingEvidence = false;
        for (const id of active) {
          const evidence = placementSemesters.get(id);
          if (!evidence) { missingEvidence = true; continue; }
          const known = new Set(evidence.filter((ordinal): ordinal is number => ordinal !== undefined));
          if ([...known].some(ordinal => !spanSet.has(ordinal))) {
            return result('fail', `הקורס השנתי ${id} משובץ מחוץ לרצף הסמסטרים השנתי (${sorted.join(', ')}).`);
          }
          if (known.size !== evidence.length) { missingEvidence = true; continue; }
          if (known.size !== spanSet.size) {
            return result('fail', `הקורס השנתי ${id} משובץ רק בחלק מרצף הסמסטרים השנתי (${sorted.join(', ')}); קורס שנתי תופס את כל הרצף יחד.`);
          }
        }
        if (missingEvidence) return review('לחלק מהקורסים השנתיים אין סמסטר לימודים מזוהה; לא ניתן לוודא שהם תופסים את כל הרצף השנתי.');
        return finish(
          active.length ? 'כל הקורסים השנתיים שנבדקו תופסים את כל הרצף השנתי.' : 'לא נבחרו קורסים שעליהם חל הכלל השנתי.',
          ['semesters'],
        );
      }
      case 'study_duration': {
        // `max_semesters` is a hard cap and fails. `semesters`/`years` state
        // the nominal duration: exceeding it may be covered by an approved
        // extension the context does not model, so it is advisory
        // (needs_review), never a fabricated failure or pass. An
        // extension-only rule has no base duration to check against.
        const maxSemesters = params.max_semesters;
        const nominalSemesters = params.semesters;
        const years = params.years;
        const extensionYears = params.extension_years;
        if (ids.size !== rule.course_ids.length || ![...ids].every(courseId) ||
            (maxSemesters === undefined && nominalSemesters === undefined &&
             years === undefined && extensionYears === undefined) ||
            (maxSemesters !== undefined && !positiveInteger(maxSemesters)) ||
            (nominalSemesters !== undefined && !positiveInteger(nominalSemesters)) ||
            (years !== undefined && !positiveInteger(years)) ||
            (extensionYears !== undefined &&
             !(typeof extensionYears === 'number' && Number.isFinite(extensionYears) && extensionYears > 0)) ||
            (nominalSemesters !== undefined && years !== undefined &&
             (nominalSemesters as number) !== 2 * (years as number))) {
          return review('כלל משך הלימודים אינו מגדיר משך תקין בסמסטרים או בשנים.');
        }
        const nominal = typeof nominalSemesters === 'number' ? nominalSemesters
          : typeof years === 'number' ? 2 * years : undefined;
        if (maxSemesters === undefined && nominal === undefined) {
          return review('כלל הארכת הלימודים תלוי באישור ובמשך הבסיס, שאינם ממומשים בהערכה.');
        }
        // Empty course_ids scopes the rule to the whole plan; otherwise only
        // the listed courses' placements count.
        const scoped = ids.size > 0;
        const relevantSelected = scoped ? active : [...selected];
        let missingEvidence = false;
        let beyondNominal = false;
        for (const id of relevantSelected) {
          const evidence = placementSemesters.get(id);
          if (!evidence) { missingEvidence = true; continue; }
          for (const ordinal of evidence) {
            if (ordinal === undefined) { missingEvidence = true; continue; }
            if (typeof maxSemesters === 'number' && ordinal > maxSemesters) {
              return result('fail', `הקורס ${id} משובץ בסמסטר ${ordinal}, מעבר למשך המרבי של ${maxSemesters} סמסטרים.`);
            }
            if (nominal !== undefined && ordinal > nominal) beyondNominal = true;
          }
        }
        if (beyondNominal) {
          return review(`יש שיבוץ מעבר למשך הנומינלי של ${nominal} סמסטרים; הארכה מאושרת אינה ממומשת בהערכה.`);
        }
        if (missingEvidence) return review('לחלק מהקורסים אין סמסטר לימודים מזוהה; לא ניתן לוודא את משך הלימודים.');
        return finish('כל השיבוצים שנבדקו בתוך משך הלימודים המוגדר.', ['max_semesters', 'semesters', 'years']);
      }
      case 'load_limit': {
        // Modeled bounds: a course-count cap over the degree
        // (max_courses + scope: 'degree') or per semester (scope:
        // 'semester' / max_per_semester) over the listed courses. A minimum
        // load fraction needs a full-load baseline and approval state the
        // context does not carry, and a cap with no listed courses needs the
        // course set it counts (e.g. graduate level) — both needs_review.
        const maxCourses = params.max_courses;
        const scope = params.scope;
        const maxPerSemester = params.max_per_semester;
        const minFraction = params.min_load_fraction_without_approval;
        const maxOverlap = params.max_timetable_overlap_hours_without_approval;
        const examOverlap = params.exam_overlap_requires_approval;
        if (ids.size !== rule.course_ids.length || ![...ids].every(courseId) ||
            (maxCourses === undefined && maxPerSemester === undefined && minFraction === undefined &&
             maxOverlap === undefined && examOverlap === undefined) ||
            (maxOverlap !== undefined &&
             !(typeof maxOverlap === 'number' && Number.isFinite(maxOverlap) && maxOverlap >= 0)) ||
            (examOverlap !== undefined && examOverlap !== true) ||
            (maxCourses !== undefined && !nonnegativeInteger(maxCourses)) ||
            (maxPerSemester !== undefined && !nonnegativeInteger(maxPerSemester)) ||
            (minFraction !== undefined &&
             !(typeof minFraction === 'number' && Number.isFinite(minFraction) &&
               minFraction > 0 && minFraction <= 1)) ||
            (scope !== undefined && scope !== 'degree' && scope !== 'semester') ||
            (maxCourses !== undefined && scope === undefined) ||
            (scope !== undefined && maxCourses === undefined) ||
            (!ids.size && (maxCourses !== undefined || maxPerSemester !== undefined) &&
             params.course_level === undefined)) {
          return review('כלל היקף הלימודים אינו מגדיר גבול תקין וקבוצת קורסים מזוהה.');
        }
        const perSemesterCaps = [
          ...(typeof maxPerSemester === 'number' ? [maxPerSemester] : []),
          ...(scope === 'semester' && typeof maxCourses === 'number' ? [maxCourses] : []),
        ];
        if (scope === 'degree' && typeof maxCourses === 'number' && active.length > maxCourses) {
          return result('fail', `נבחרו ${active.length} קורסים מתוך הכלל; מותר לכל היותר ${maxCourses} לאורך התואר.`);
        }
        let missingEvidence = false;
        if (perSemesterCaps.length) {
          if (!ids.size) {
            missingEvidence = true;
          } else {
            const bySemester = new Map<number, Set<string>>();
            for (const id of active) {
              const evidence = placementSemesters.get(id);
              if (!evidence) { missingEvidence = true; continue; }
              for (const ordinal of evidence) {
                if (ordinal === undefined) { missingEvidence = true; continue; }
                const inSemester = bySemester.get(ordinal) ?? new Set<string>();
                inSemester.add(id);
                bySemester.set(ordinal, inSemester);
              }
            }
            for (const [ordinal, inSemester] of bySemester) {
              const cap = Math.min(...perSemesterCaps);
              if (inSemester.size > cap) {
                return result('fail', `בסמסטר ${ordinal} שובצו ${inSemester.size} קורסים מתוך הכלל; מותר לכל היותר ${cap} בסמסטר.`);
              }
            }
          }
        }
        if (minFraction !== undefined) {
          return review('היקף לימודים מינימלי תלוי בעומס מלא ובאישורים, שאינם ממומשים בהערכה.');
        }
        if (maxOverlap !== undefined || examOverlap !== undefined) {
          // Registration-overlap bound: no lesson/exam times in the context,
          // so overlap can neither pass nor fail honestly.
          const bounds: string[] = [];
          if (maxOverlap !== undefined) {
            bounds.push(`חפיפת מערכת מעל ${String(maxOverlap)} שעות טעונה אישור מראש`);
          }
          if (examOverlap !== undefined) bounds.push('חפיפת בחינות טעונה אישור');
          return review(`כלל הרישום קובע: ${bounds.join('; ')}; ` +
            'בהערכה אין שעות שיעורים או בחינות, ולכן לא ניתן לאמת חפיפה.');
        }
        if (missingEvidence) {
          return review(ids.size
            ? 'לחלק מהקורסים אין סמסטר לימודים מזוהה; לא ניתן לוודא את גבול ההיקף לסמסטר.'
            : 'קבוצת הקורסים שעליה חל גבול ההיקף אינה מזוהה בהערכה.');
        }
        return finish('היקף הקורסים שנבדק עומד בגבול המוגדר.',
          ['max_courses', 'scope', 'max_per_semester', 'min_load_fraction_without_approval']);
      }
      case 'cohort_restriction': {
        // Personal eligibility (cohort/program membership, a minimum
        // average, recommended-plan completion, bidding registration) is
        // not in the context, so a selected course can never be certified:
        // needs_review naming exactly what is missing. Only an explicit
        // time window in params (semesters/years) can fail definitely, and
        // an unselected course passes — the restriction does not apply.
        const { cohort, semesters, years, min_average: minAverage,
          completed_recommended_plan: completedPlan, program, registration } = params;
        const recognized = ['cohort', 'semesters', 'years', 'min_average',
          'completed_recommended_plan', 'program', 'registration'];
        if (!ids.size || ids.size !== rule.course_ids.length || ![...ids].every(courseId) ||
            !recognized.some(key => params[key] !== undefined) ||
            (cohort !== undefined && !courseId(cohort)) ||
            (semesters !== undefined && !integerList(semesters)) ||
            (years !== undefined && !integerList(years)) ||
            (minAverage !== undefined &&
             !(typeof minAverage === 'number' && Number.isFinite(minAverage) && minAverage > 0)) ||
            (completedPlan !== undefined && completedPlan !== true) ||
            (program !== undefined && !courseId(program)) ||
            (registration !== undefined && !courseId(registration))) {
          return review('כלל הזכאות האישית אינו מגדיר קורסים ותנאי זכאות תקינים.');
        }
        if (!active.length) {
          return finish('לא נבחרו קורסים שעליהם חלה מגבלת הזכאות האישית.', recognized);
        }
        let missingSemester = false;
        for (const id of active) {
          const evidence = placementSemesters.get(id);
          if (!evidence) { missingSemester = true; continue; }
          for (const ordinal of evidence) {
            if (ordinal === undefined) { missingSemester = true; continue; }
            const violates = (Array.isArray(semesters) && !semesters.includes(ordinal)) ||
              (Array.isArray(years) && !years.includes(Math.ceil(ordinal / 2)));
            if (violates) {
              return result('fail', `הקורס ${id} משובץ בסמסטר ${ordinal}, מחוץ לחלון הזמן המפורש של כלל הזכאות.`);
            }
          }
        }
        const missing: string[] = [];
        if (cohort !== undefined) missing.push(`שיוך למחזור או לתוכנית (${String(cohort)})`);
        if (program !== undefined) missing.push(`שיוך לתוכנית (${String(program)})`);
        if (minAverage !== undefined) missing.push(`ממוצע של ${String(minAverage)} לפחות`);
        if (completedPlan !== undefined) missing.push('השלמת התוכנית המומלצת');
        if (registration !== undefined) missing.push(`רישום במתכונת ${String(registration)}`);
        if (missingSemester && (semesters !== undefined || years !== undefined)) {
          missing.push('סמסטר לימודים מזוהה לשיבוץ');
        }
        const unknown = unknownParams(recognized);
        if (unknown.length) missing.push(`תנאים נוספים שאינם נבדקים (${unknown.join(', ')})`);
        if (!missing.length) {
          return result('pass', 'השיבוצים שנבדקו בתוך חלון הזמן המפורש של הכלל, ואין בו תנאי זכאות אישיים.');
        }
        return review(`נבחרו קורסים עם תנאי זכאות אישיים (${active.join(', ')}); ` +
          `בהערכה אין נתון לאימות: ${missing.join('; ')}.`);
      }
      case 'language_requirement': {
        // Explanatory only (see the function doc): no course in the context
        // carries a language of instruction, so neither pass nor fail can
        // be evidenced. A malformed shape is still named as such.
        const { language, min_courses: minCourses, applies_to: appliesTo } = params;
        if (ids.size !== rule.course_ids.length || ![...ids].every(courseId) ||
            !courseId(language) || !positiveInteger(minCourses) ||
            (appliesTo !== undefined && !courseId(appliesTo))) {
          return review('כלל דרישת השפה אינו מגדיר שפה ומספר קורסים מינימלי תקינים.');
        }
        const languageName = language === 'en' ? 'אנגלית (en)' : String(language);
        const unknown = unknownParams(['language', 'min_courses', 'applies_to']);
        return review(`נדרשים לפחות ${String(minCourses)} קורסים בשפת הוראה ${languageName}` +
          `${appliesTo !== undefined ? ` (${String(appliesTo)})` : ''}; ` +
          'בהערכה אין נתון שפת הוראה לקורסים, ולכן לא ניתן לאמת את הדרישה.' +
          (unknown.length ? ` תנאים נוספים אינם נבדקים (${unknown.join(', ')}).` : ''));
      }
      case 'prerequisite_substitute': {
        // Explanatory only, in both recorded shapes: a course whose
        // prerequisite may be recognized through a substitute course (ME
        // 0512-4362 via 0542-3243), and a one-way category substitution
        // (CS core instead of elective, never the reverse). The context
        // carries neither a prerequisite graph / recognition approval nor
        // category assignment and credit quotas for placed courses, so
        // placement or completion alone can never certify either shape.
        const { course, accepted_prerequisite: accepted,
          from_category: fromCategory, to_category: toCategory,
          one_way: oneWay, reverse_allowed: reverseAllowed,
          also_completes_total_from: completesTotalFrom } = params;
        const recognized = ['course', 'accepted_prerequisite', 'from_category',
          'to_category', 'one_way', 'reverse_allowed', 'also_completes_total_from'];
        const unknown = unknownParams(recognized);
        const unknownSuffix = unknown.length
          ? ` תנאים נוספים אינם נבדקים (${unknown.join(', ')}).` : '';
        const malformed = () => review(
          'כלל תחליף הקדם אינו מגדיר תחליף תקין: קורס וקדם מוכר מתוך רשימת הקורסים, או החלפת קטגוריות תקינה.');
        if (!ids.size || ids.size !== rule.course_ids.length || ![...ids].every(courseId)) {
          return malformed();
        }
        const courseForm = course !== undefined || accepted !== undefined;
        const categoryForm = fromCategory !== undefined || toCategory !== undefined ||
          oneWay !== undefined || reverseAllowed !== undefined ||
          completesTotalFrom !== undefined;
        if (courseForm === categoryForm) return malformed();
        if (courseForm) {
          if (!courseId(course) || !courseId(accepted) || course === accepted ||
              !ids.has(course) || !ids.has(accepted)) return malformed();
          return review(`לפי הכלל ניתן להכיר ב־${accepted} כקדם ל־${course}; ` +
            'בהערכה אין מודל של רשימת דרישות הקדם, הכרה בתחליף או אישור הכרה, ' +
            'ולכן שיבוץ או השלמה של הקורסים לבדם אינם מאמתים את ההכרה.' + unknownSuffix);
        }
        if (!courseId(fromCategory) || !courseId(toCategory) || fromCategory === toCategory ||
            (oneWay !== undefined && typeof oneWay !== 'boolean') ||
            (reverseAllowed !== undefined && typeof reverseAllowed !== 'boolean') ||
            (completesTotalFrom !== undefined &&
             !(Array.isArray(completesTotalFrom) && completesTotalFrom.length > 0 &&
               completesTotalFrom.every(courseId) &&
               new Set(completesTotalFrom).size === completesTotalFrom.length))) {
          return malformed();
        }
        const direction = [
          `קורס מ־${fromCategory} יכול להחליף קורס מ־${toCategory}`,
          ...(oneWay === true ? ['בכיוון אחד בלבד']
            : oneWay === false ? ['ההחלפה אינה מוגדרת כחד־כיוונית'] : []),
          ...(reverseAllowed === false ? ['הכיוון ההפוך אינו מותר']
            : reverseAllowed === true ? ['הכיוון ההפוך מותר לפי הכלל'] : []),
          ...(Array.isArray(completesTotalFrom)
            ? [`השלמת סך התואר יכולה לבוא מ־${completesTotalFrom.join(', ')}`] : []),
        ].join('; ');
        return review(`לפי הכלל, ${direction}; ` +
          'בהערכה אין שיוך קטגוריות, מינימומי קטגוריות ומכסת ש"ס לקורסים המשובצים, ' +
          'ולכן לא ניתן לאמת את כיוון ההחלפה מול מינימומי הקטגוריות והמכסה.' + unknownSuffix);
      }
      case 'general_requirement_exemption': {
        // Explanatory only (ME music_tech exempt from שאר רוח): the context
        // carries no program/cluster membership and no granted-exemption
        // model, so neither "exempt" nor "requirement still owed" can be
        // evidenced. No exemption is ever inferred from placements.
        const { program, requirement } = params;
        if (ids.size !== rule.course_ids.length || ![...ids].every(courseId) ||
            !courseId(program) || !courseId(requirement)) {
          return review('כלל פטור הדרישה הכללית אינו מגדיר תוכנית ודרישה תקינות.');
        }
        const requirementName = requirement === 'general_requirement'
          ? 'שאר רוח (general_requirement)' : String(requirement);
        const unknown = unknownParams(['program', 'requirement']);
        return review(`לפי הכלל, תלמידי ${String(program)} פטורים מדרישת ${requirementName}; ` +
          'בהערכה אין נתון שיוך לתוכנית או למקבץ ואין מודל של פטור שניתן בפועל, ' +
          'ולכן לא ניתן לאמת שהפטור חל או שהדרישה נסגרה.' +
          (unknown.length ? ` תנאים נוספים אינם נבדקים (${unknown.join(', ')}).` : ''));
      }
      case 'prerequisite_policy': {
        // Explanatory only, in both recorded shapes: before-or-concurrent
        // prerequisites satisfied by attendance + exam eligibility, and
        // conditional advanced-course study for reserve-duty /
        // pregnancy-parenthood-eligible students. The context carries no
        // prerequisite graph, attendance or exam-eligibility data, student
        // status, or conditional approval — none is invented.
        const { prerequisite_may_be_concurrent: mayBeConcurrent,
          satisfied_by: satisfiedBy, applies_to: appliesTo,
          rule: policyRule } = params;
        const recognized = ['prerequisite_may_be_concurrent', 'satisfied_by',
          'applies_to', 'rule'];
        if (ids.size !== rule.course_ids.length || ![...ids].every(courseId) ||
            !recognized.some(key => params[key] !== undefined) ||
            (mayBeConcurrent !== undefined && typeof mayBeConcurrent !== 'boolean') ||
            (satisfiedBy !== undefined && !courseId(satisfiedBy)) ||
            (appliesTo !== undefined &&
             !(Array.isArray(appliesTo) && appliesTo.length > 0 &&
               appliesTo.every(courseId) &&
               new Set(appliesTo).size === appliesTo.length)) ||
            (policyRule !== undefined && !courseId(policyRule))) {
          return review('כלל מדיניות הקדם אינו מגדיר מדיניות תקינה: לימוד מקביל, אופן עמידה בקדם, או אוכלוסייה וכלל מותנה.');
        }
        const parts: string[] = [];
        const missing: string[] = [];
        if (mayBeConcurrent !== undefined || satisfiedBy !== undefined) {
          parts.push([
            ...(mayBeConcurrent === true
              ? ['קורס קדם יכול להילמד לפני הקורס המתקדם או במקביל אליו']
              : mayBeConcurrent === false
                ? ['קורס קדם אינו יכול להילמד במקביל לקורס המתקדם'] : []),
            ...(satisfiedBy !== undefined
              ? [`עמידה בקדם מוגדרת כ־${String(satisfiedBy)}`] : []),
          ].join('; '));
          missing.push('רשימת דרישות קדם לכל קורס', 'נתון נוכחות וזכאות לבחינה בקורס הקדם');
        }
        if (appliesTo !== undefined || policyRule !== undefined) {
          parts.push([
            ...(Array.isArray(appliesTo) ? [`חל על: ${appliesTo.join(', ')}`] : []),
            ...(policyRule !== undefined ? [String(policyRule)] : []),
          ].join('; '));
          missing.push('סטטוס התלמיד', 'אישור לימוד מותנה והשלמת חובות קורס הקדם');
        }
        const unknown = unknownParams(recognized);
        if (unknown.length) missing.push(`תנאים נוספים שאינם נבדקים (${unknown.join(', ')})`);
        return review(`לפי הכלל, ${parts.join('; ')}; ` +
          `בהערכה אין נתון לאימות: ${missing.join('; ')}, ` +
          'ולכן שיבוץ או השלמה של קורסים לבדם אינם מאמתים את מדיניות הקדם.');
      }
      default:
        return review(`סוג הכלל ${rule.kind} אינו נתמך בהערכה האוטומטית.`);
    }
  });
}
