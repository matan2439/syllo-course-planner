/**
 * Review-only scoped interest evidence for opt-in editable degree previews.
 *
 * Deliberately separate from AcademicFocusArea, semantic capability extraction,
 * model tool options and numeric planner scoring. The source of truth is an
 * audited current-year official program listing, not a syllabus assertion.
 * Only a registry-pinned hidden draft may opt into this resolver.
 */
import { getProgramEntry, isEditableDegreePreview } from '../../shared/programs';

interface Choice {
  id: string;
  labelHe: string;
}

interface TitleHint {
  area: string;
  raw_title_phrase: string;
  evidence_ids: string[];
  scope: 'title_only';
}

interface ClusterMembership {
  category_id: string;
  evidence_id: string;
}

interface ReviewedCourse {
  course_id: string;
  name_he: string;
  requirement: 'mandatory' | 'elective';
  cluster_memberships: ClusterMembership[];
  title_topic_hints: TitleHint[];
  title_evidence_ids: string[];
  offering_status: string;
  offered_semesters: string[];
  syllabus_topic_status: 'not_verified';
}

interface Catalog {
  program_id: string;
  source_year: number;
  tcid: string;
  scope: 'review_only_official_listings_not_syllabus_content';
  sections: Array<{ category_id: string; label_he: string; evidence_id: string }>;
  courses: ReviewedCourse[];
}

interface Source {
  institution: string;
  sourceYear: number;
  tcid: string;
  areas: readonly Choice[];
  load: () => Catalog;
}

// Sources are keyed by exact registry program ID, never a degree-base prefix;
// a later catalog year or different institution cannot borrow these facts.
const SOURCES: Readonly<Record<string, Source>> = {
  industrial_engineering_2027: {
    institution: 'tau',
    sourceYear: 2026,
    tcid: '8913',
    areas: [
      { id: 'operations_logistics', labelHe: 'תפעול, לוגיסטיקה וחקר ביצועים' },
      { id: 'organizational_management', labelHe: 'ניהול וארגון' },
      { id: 'information_systems', labelHe: 'מערכות מידע' },
      { id: 'human_factors', labelHe: 'הנדסת גורמי אנוש' },
      { id: 'economics_finance_marketing', labelHe: 'כלכלה, מימון ושיווק' },
      { id: 'data_statistics', labelHe: 'נתונים וסטטיסטיקה' },
      { id: 'machine_learning_ai', labelHe: 'למידת מכונה ובינה מלאכותית' },
    ],
    // Lazily accessed only after preview and source identity gates. The file is
    // deterministically reproduced and checked against official evidence in Python.
    load: () => require('../../data/degrees/tau/industrial_engineering/2027/interest-catalog-review.json'),
  },
};

function sourceFor(programId: string): { source: Source; catalog: Catalog } | null {
  const source = Object.prototype.hasOwnProperty.call(SOURCES, programId) ? SOURCES[programId] : null;
  const program = getProgramEntry(programId);
  if (!source || program?.status !== 'draft' || program.publicPlanner || !isEditableDegreePreview(programId)) return null;
  if (program.institution !== source.institution || program.sourceYear !== source.sourceYear || program.sourceIds.tcid !== source.tcid) return null;
  const catalog = source.load();
  if (catalog.program_id !== programId || catalog.source_year !== source.sourceYear ||
      catalog.tcid !== source.tcid || catalog.scope !== 'review_only_official_listings_not_syllabus_content') return null;
  return { source, catalog };
}

/** Separate question choices: being in a cluster never proves a taught topic. */
export function scopedDraftInterestChoices(programId: string) {
  const scoped = sourceFor(programId);
  if (!scoped) return null;
  return {
    programId,
    sourceYear: scoped.source.sourceYear,
    scope: 'official_listing_review_only' as const,
    focusPromptHe: 'אילו תחומי עניין תרצה לבדוק? כרגע הזיהוי מבוסס על שמות הקורסים בלבד, לא על תוכן הסילבוסים.',
    focusAreas: scoped.source.areas.map(area => ({ ...area })),
    clusterPromptHe: 'האם יש מקבצי בחירה רשמיים שתרצה לבחון? שיוך למקבץ אינו הוכחה לתוכן הקורס.',
    clusters: scoped.catalog.sections.map(section => ({ id: section.category_id, labelHe: section.label_he, evidenceId: section.evidence_id })),
  };
}

function selected(raw: unknown, allowed: readonly string[]) {
  const values = Array.isArray(raw) ? [...new Set(raw.filter((r): r is string => typeof r === 'string'))] : [];
  const known = new Set(allowed);
  return { confirmed: allowed.filter(id => values.includes(id)), unrecognized: values.filter(id => !known.has(id)) };
}

/**
 * The offline evidence resolver: only explicitly selected IDs in this
 * program's vocabulary are considered. Never provides fit scores, recommends
 * a plan, or certifies syllabus content, offering eligibility or absence of
 * any topic. Unknown course IDs and unavailable sources fail closed.
 */
export function resolveScopedDraftInterest(programId: string, raw: unknown, courseIds: readonly string[]) {
  const scoped = sourceFor(programId);
  if (!scoped) return null;
  const input = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const focus = selected(input.focusAreas, scoped.source.areas.map(area => area.id));
  const clusters = selected(input.clusterIds, scoped.catalog.sections.map(section => section.category_id));
  const byId = new Map(scoped.catalog.courses.map(course => [course.course_id, course]));
  const missingCourseIds: string[] = [];
  const courses = [];
  for (const id of new Set(courseIds)) {
    const row = byId.get(id);
    if (!row) { missingCourseIds.push(id); continue; }
    // Keep the official course and the selected signals distinct. A missing title
    // hit is unknown rather than a negative/no-content assertion.
    const titleHints = row.title_topic_hints.filter(hint => focus.confirmed.includes(hint.area));
    const clusterMemberships = row.cluster_memberships.filter(member => clusters.confirmed.includes(member.category_id));
    courses.push({
      courseId: id,
      officialTitleHe: row.name_he,
      titleEvidenceIds: [...row.title_evidence_ids],
      titleTopicHints: titleHints.map(hint => ({ ...hint, evidence_ids: [...hint.evidence_ids] })),
      officialClusterMemberships: clusterMemberships.map(member => ({ ...member })),
      titleTopicStatus: titleHints.length ? 'title_hint_only' as const : 'no_reviewed_selected_title_hint' as const,
      syllabusTopicStatus: 'not_verified' as const,
      offering: { sourceYear: scoped.source.sourceYear, status: row.offering_status, semesters: [...row.offered_semesters] },
    });
  }
  return {
    programId,
    sourceYear: scoped.source.sourceYear,
    scope: 'official_listing_review_only' as const,
    profile: { focusAreas: focus.confirmed, clusterIds: clusters.confirmed },
    unrecognized: { focusAreas: focus.unrecognized, clusterIds: clusters.unrecognized },
    unsupportedProfileFields: Object.keys(input).filter(key => key !== 'focusAreas' && key !== 'clusterIds').sort(),
    courses,
    missingCourseIds,
  };
}
