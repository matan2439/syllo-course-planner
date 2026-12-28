import type { Dispatch, SetStateAction } from 'react'
import type { GeneratedPlanModel } from '../../../../shared/planner/model'
import type { PreferenceProfile } from '../../../../api/ai/preference_model'
import PreferenceConversation from '../../agent/components/PreferenceConversation'
import CompletedCoursesPanel, { type AcademicStatusDraft } from '../../courses/components/CompletedCoursesPanel'
import CourseNamePicker, { type PickerCourse } from '../../courses/components/CourseNamePicker'
import type { RequirementCategoryVM } from '../../../lib/requirements'
import { DEGREE_YEAR_LABELS, DEGREE_YEARS, type DegreeYear } from '../../../lib/planner/semester-window'
import { useLocale } from '../../locale/LocaleProvider'
import { categoryTitle } from '../../courses/components/course-category'


/** Values match api/ai/gateway_assessment.ts GATEWAY_ASSESSMENT_TYPES. */
const GATEWAY_ASSESSMENT_OPTIONS = [
  { value: 'final_exam', label: 'בחינה סופית', en: 'Final exam' },
  { value: 'home_exam', label: 'בחינת בית', en: 'Take-home exam' },
  { value: 'paper', label: 'עבודה או פרויקט', en: 'Paper or project' },
]

/**
 * What the assistant (and the progress view) needs to know. Inside the agent conversation it is a
 * collapsed optional section; as `alwaysOpen` (the workspace profile tab) it is a first-class panel.
 */
export default function AgentPreferencePanel({
  programId, pickerCourses, catalogHoursById, academicStatus, updateAcademicStatus,
  maxHours, setMaxHours, priorHours, setPriorHours, gatewayCategory = null, completedCategoryCounts = {},
  setCompletedCategoryCounts = () => undefined, wantIds, setWantIds, excludeIds, setExcludeIds, gatewayAssessments = [], setGatewayAssessments = () => undefined,
  exclusionsNoneConfirmed, setExclusionsNoneConfirmed, updatePreferenceVersion, onProfileChange, proposal, stale, alwaysOpen = false,
  currentDegreeYear = null, onCurrentDegreeYearChange, degreeYears = DEGREE_YEARS, part = 'all',
}: {
  programId: string
  pickerCourses: PickerCourse[]
  catalogHoursById: Record<string, number | null | undefined>
  academicStatus: AcademicStatusDraft
  updateAcademicStatus: (next: AcademicStatusDraft) => void
  maxHours: string
  setMaxHours: (value: string) => void
  priorHours: string
  setPriorHours: (value: string) => void
  /** The program's שער רוח requirement, when it has one — name and minimum come from program data. */
  gatewayCategory?: RequirementCategoryVM | null
  completedCategoryCounts?: Record<string, number>
  setCompletedCategoryCounts?: (counts: Record<string, number>) => void
  wantIds: string[]
  setWantIds: (ids: string[]) => void
  excludeIds: string[]
  setExcludeIds: (ids: string[]) => void
  /** Preferred שער רוח final-assessment types; empty = no preference. */
  gatewayAssessments?: string[]
  setGatewayAssessments?: (types: string[]) => void
  exclusionsNoneConfirmed: boolean
  setExclusionsNoneConfirmed: Dispatch<SetStateAction<boolean>>
  /** Any preference edit invalidates proposals built from the old preferences. */
  updatePreferenceVersion: () => void
  onProfileChange: (profile: PreferenceProfile) => void
  proposal: GeneratedPlanModel | null
  stale: boolean
  alwaysOpen?: boolean
  /** The student's current year in the degree; it decides which years the weekly schedule shows. */
  currentDegreeYear?: DegreeYear | null
  onCurrentDegreeYearChange?: (year: DegreeYear) => void
  /** The year buttons offered; later years appear once the board has semesters in them. */
  degreeYears?: readonly DegreeYear[]
  /** 'studies' = facts about the student (profile); 'planning' = answers the assistant asked for (assistant panel). */
  part?: 'all' | 'studies' | 'planning'
}) {
  const { t, dir } = useLocale()
  const input = 'w-24 rounded-lg border border-[var(--border)] bg-transparent px-2.5 py-1.5 text-sm text-[var(--text)]'
  const row = 'flex items-center justify-between gap-3 text-xs'
  const checkbox = 'size-4 shrink-0 accent-[var(--purple-strong)]'
  const heading = 'text-sm font-semibold text-[var(--text)]'
  const toggleAssessment = (type: string, on: boolean) => {
    setGatewayAssessments(on ? [...gatewayAssessments, type] : gatewayAssessments.filter((t) => t !== type))
    updatePreferenceVersion()
  }
  const hasGateway = Boolean(gatewayCategory && gatewayCategory.minCourses > 0)

  const body = (
        <div className="mt-3 flex flex-col gap-5" dir={dir}>
          {part !== 'planning' && <section aria-label={t('הלימודים שלי', 'My studies')} className="flex flex-col gap-2.5">
            <h3 className={heading}>{t('הלימודים שלי', 'My studies')}</h3>
            {onCurrentDegreeYearChange && (
              <div className="flex flex-col gap-1.5 text-xs">
                <span id="current-degree-year-label">{t('השנה שלי בתואר', 'My degree year')}</span>
                <div role="radiogroup" aria-labelledby="current-degree-year-label"
                  className="grid gap-1 rounded-xl border border-[var(--border)] p-1" style={{ gridTemplateColumns: `repeat(${degreeYears.length}, minmax(0, 1fr))` }}>
                  {degreeYears.map((year) => {
                    const checked = currentDegreeYear === year
                    return (
                      <button key={year} type="button" role="radio" aria-checked={checked}
                        onClick={() => onCurrentDegreeYearChange(year)}
                        className={`rounded-lg px-2 py-1.5 text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--purple)] ${
                          checked
                            ? 'bg-[var(--purple)]/20 text-[var(--purple-strong)]'
                            : 'text-[var(--text-muted)] hover:bg-[var(--purple)]/10 hover:text-[var(--text)]'
                        }`}>
                        {t(DEGREE_YEAR_LABELS[year], `Year ${year}`)}
                      </button>
                    )
                  })}
                </div>
              </div>
            )}
            {/* Exemptions have no first-class record yet (no DB field), so this
                documents the workaround on the existing controls instead of
                promising a feature that does not exist. The hours-only route
                mirrors build-plan-request's max(named, entered total) rule and
                completed-credit.ts, which shows it on the quota badge. It sits
                BEFORE the fields it explains, not buried below them. */}
            <section aria-label={t('פטורים', 'Exemptions')} className="flex flex-col gap-1.5 rounded-xl border border-[var(--border)] p-3 text-xs leading-relaxed">
              <h4 className="text-xs font-semibold">{t('פטורים', 'Exemptions')}</h4>
              <p className="text-[var(--text-muted)]">
                {t(
                  'אין עדיין רישום פטור נפרד בפרופיל. עד שיהיה, כך מייצגים פטור כדי שהמכסה והדרישות לא יטעו:',
                  'There is no separate exemption record in the profile yet. Until there is, represent an exemption like this so the quota and requirements stay honest:',
                )}
              </p>
              <ul className="flex list-disc flex-col gap-1 ps-4">
                <li>
                  {t(
                    'פטור מקורס ספציפי: סמנו את הקורס ברשימת הקורסים שהשלמתם בהמשך (או חפשו אותו בקורסי הבחירה שהשלמתם) — הוא ייספר למכסה ולקטגוריה כמו קורס שהושלם.',
                    'Exemption from a specific course: mark the course in the completed-courses list below (or search for it among completed electives) — it counts toward the quota and its category like a completed course.',
                  )}
                </li>
                {hasGateway && gatewayCategory && (
                  <li>
                    {t(
                      `פטור ${gatewayCategory.title}: הזינו בשדה "${gatewayCategory.title} שהשלמתי" את מספר הקורסים שהפטור מכסה (פטור מלא = ${gatewayCategory.minCourses}) — הם ייספרו לדרישת הקטגוריה ולמכסת השעות.`,
                      `${categoryTitle(gatewayCategory.id, gatewayCategory.title, 'en')} exemption: enter how many courses the exemption covers in the "${categoryTitle(gatewayCategory.id, gatewayCategory.title, 'en')} completed" field (a full exemption = ${gatewayCategory.minCourses}) — they count toward the category requirement and the hours quota.`,
                    )}
                  </li>
                )}
                <li>
                  {t(
                    'פטור שעות בלי קורס (למשל פטור רובר של 2 ש״ש): כללו את שעות הפטור בשדה "ש״ש שהושלמו מחוץ לרשימה". שימו לב: השדה הוא סך השעות שהושלמו, לא תוספת מעל הקורסים שסימנתם — המערכת סופרת את הגבוה מבין סך הקורסים המסומנים והסכום שהזנתם, אז הזינו סכום כולל שמכיל גם את שעות הפטור.',
                    'Hours-only exemption with no course behind it (e.g. a Rover 2 weekly-hours exemption): include the exemption hours in the "weekly hours completed outside this list" field. Note: that field is the total completed hours, not an addition on top of the courses you marked — the system counts the higher of the marked-course total and the amount you enter, so enter a combined total that includes the exemption hours.',
                  )}
                </li>
              </ul>
            </section>
            <CompletedCoursesPanel
              programId={programId}
              catalogCourses={pickerCourses}
              catalogHoursById={catalogHoursById}
              value={academicStatus}
              onChange={updateAcademicStatus}
            />
            <label className={row}>
              {t('ש״ש שהושלמו מחוץ לרשימה', 'Weekly hours completed outside this list')}
              <input name="known-completed-hours" aria-label={t('שעות שהושלמו', 'Completed hours')} inputMode="numeric" value={priorHours} placeholder="0"
                onChange={(e) => { setPriorHours(e.target.value); updatePreferenceVersion() }}
                className={input} />
            </label>
            {hasGateway && gatewayCategory && (
              <label className={row}>
                {t(`${gatewayCategory.title} שהשלמתי (מתוך ${gatewayCategory.minCourses})`, `${categoryTitle(gatewayCategory.id, gatewayCategory.title, 'en')} completed (of ${gatewayCategory.minCourses})`)}
                <input name="completed-gateway-courses" aria-label={t(`${gatewayCategory.title} שהשלמתי`, `${categoryTitle(gatewayCategory.id, gatewayCategory.title, 'en')} completed`)}
                  type="number" inputMode="numeric" min={0} max={gatewayCategory.minCourses} step={1} placeholder="0"
                  value={completedCategoryCounts[gatewayCategory.id] ?? ''}
                  onChange={(e) => {
                    const n = Math.min(gatewayCategory.minCourses, Math.max(0, Math.floor(Number(e.target.value) || 0)))
                    const { [gatewayCategory.id]: _dropped, ...rest } = completedCategoryCounts
                    setCompletedCategoryCounts(e.target.value === '' ? rest : { ...rest, [gatewayCategory.id]: n })
                    updatePreferenceVersion()
                  }}
                  className={input} />
              </label>
            )}
          </section>}

          {part !== 'studies' && <>
          <section aria-label={t('העדפות לתכנון', 'Planning preferences')} className={`flex flex-col gap-3 ${part === 'all' ? 'border-t border-[var(--border)] pt-4' : ''}`}>
            {part === 'all' && <h3 className={heading}>{t('העדפות לתכנון', 'Planning preferences')}</h3>}
            <label className={row}>
              {t('מקסימום ש״ש בסמסטר', 'Maximum weekly hours per semester')}
              <input id="max-weekly-hours-control" name="max-weekly-hours" aria-label={t('מגבלת שעות שבועיות', 'Weekly hours limit')} inputMode="numeric" value={maxHours} placeholder="—"
                onChange={(e) => { setMaxHours(e.target.value); updatePreferenceVersion() }}
                className={input} />
            </label>
            <CourseNamePicker inputName="wanted-course-search" label={t('קורסים שחשוב לי לשלב', 'Courses I want to include')} placeholder={t('חיפוש לפי שם…', 'Search by course name…')}
              courses={pickerCourses} selectedIds={wantIds}
              onChange={(ids) => { setWantIds(ids); updatePreferenceVersion() }} />
            <div id="excluded-courses-control" className="flex flex-col gap-1.5">
              <CourseNamePicker inputName="excluded-course-search" label={t('קורסים להימנע מהם', 'Courses to avoid')} placeholder={t('חיפוש לפי שם…', 'Search by course name…')}
                courses={pickerCourses} selectedIds={excludeIds}
                onChange={(ids) => { setExcludeIds(ids); updatePreferenceVersion() }} />
              {excludeIds.length === 0 && (
                <label className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
                  <input type="checkbox" className={checkbox} checked={exclusionsNoneConfirmed}
                    onChange={() => { setExclusionsNoneConfirmed((v) => !v); updatePreferenceVersion() }} />
                  {t('אין כאלה', 'None to avoid')}
                </label>
              )}
            </div>
            {hasGateway && (
              <fieldset className="flex flex-col gap-1.5 text-xs">
                <legend className="mb-1 text-[var(--text-muted)]">{t('סוג מטלת סיום בשער רוח (בלי סימון — כל הסוגים)', 'Shaar Ruach assessment type (leave unchecked for all types)')}</legend>
                <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                  {GATEWAY_ASSESSMENT_OPTIONS.map((o) => (
                    <label key={o.value} className="flex items-center gap-1.5">
                      <input type="checkbox" className={checkbox} checked={gatewayAssessments.includes(o.value)}
                        onChange={(e) => toggleAssessment(o.value, e.target.checked)} />
                      {t(o.label, o.en)}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
          </section>

          <PreferenceConversation
            onBuild={() => undefined}
            onProfileChange={onProfileChange}
            showBuild={false}
            showInitialQuestion={false}
            // Server-provided impact signals only refine which question is useful.
            elicitationContext={{
              ...(proposal && proposal.balanceAlternativesMaterial === false ? { irrelevantTopicIds: ['semester_balance'] } : {}),
              ...(proposal?.groundedQuestionImpact ? { groundedFeatureImpact: proposal.groundedQuestionImpact } : {}),
              ...(proposal?.topicQuestionImpact ? { topicInterestImpact: proposal.topicQuestionImpact } : {}),
              ...(proposal?.priorityQuestionImpact && !stale ? {
                objectivePriorityImpact: {
                  eligible: proposal.priorityQuestionImpact.eligible,
                  options: proposal.priorityQuestionImpact.options.map((o) => ({ value: o.value, labelHe: o.labelHe })),
                },
              } : {}),
            }}
          />
          </>}
        </div>
  )
  if (alwaysOpen) {
    return (
      // The workspace's profile region owns the "My profile" heading and label.
      <div className="flex flex-col gap-3" dir={dir}>{body}</div>
    )
  }
  return (
    <div className="flex flex-col gap-3" dir={dir}>
      <details>
        <summary className="cursor-pointer text-sm font-semibold">{part === 'planning' ? t('התשובות ששמרתי לעוזר', 'My saved answers') : t('מה חשוב לעוזר לדעת? (אופציונלי)', 'What should the assistant know? (optional)')}</summary>
        {body}
      </details>
    </div>
  )
}
