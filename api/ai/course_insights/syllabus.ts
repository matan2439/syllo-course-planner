/**
 * A course's syllabus for the co-pilot: what the program board already carries,
 * topped up with the official syllabus page itself (the board's own syllabus
 * URL, via the host-allowlisted acquireSyllabus). When the board's year has no
 * published syllabus yet, the most recent published year within the configured
 * look-back is used and labelled as such — never presented as the current one.
 */
import {
  acquireSyllabus,
  extractContentLinks,
  extractContentSections,
} from '../syllabus_source';
import type { CourseInsightConfig } from './config';
import type { HttpFetcher } from './http';
import { TtlCache } from './http';
import type { AssessmentScope, BoardSyllabus, CourseSyllabus, LiveSyllabus, TeachingScope } from './types';

export type { BoardSyllabus, CourseSyllabus, LiveSyllabus } from './types';

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);
const texts = (value: unknown): string[] =>
  (Array.isArray(value) ? value : typeof value === 'string' ? [value] : [])
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim());

/** A summary that is only the page's hours/weight header carries no content. */
function substantive(summary: string | null): string | null {
  if (!summary) return null;
  const withoutNumbers = summary.replace(/[\s\d"״׳.:()\-–]/g, '');
  // The header is a handful of short labels; real content is prose.
  return withoutNumbers.length > 40 ? summary : null;
}

/** Only expose explicit scope when it agrees with the exact official source URL.
 * Old course-level assessment strings remain unscoped; do not invent a term/group. */
function verifiedAssessmentScope(raw: any, url: string | null): AssessmentScope | null {
  const scope = raw?.syllabus_assessment_scope
  if (!scope || !url || !text(raw?.syllabus_assessment_he) ||
      !Number.isInteger(scope.academic_year) || scope.academic_year < 2000 ||
      !['A', 'B'].includes(scope.semester) || typeof scope.group !== 'string' || !/^\d{2}$/.test(scope.group) ||
      typeof raw?.course_id !== 'string' || !/^\d{4}-\d{4}$/.test(raw.course_id)) return null
  try {
    const source = new URL(url)
    if (source.origin !== 'https://ims.tau.ac.il' ||
        source.pathname.toLowerCase() !== '/tal/syllabus/syllabus_l.aspx' ||
        source.searchParams.get('course') !== raw.course_id.replace('-', '') + scope.group ||
        source.searchParams.get('year') !== String(scope.academic_year) ||
        raw.syllabus_source_url !== url) return null
  } catch { return null }
  return { academic_year: scope.academic_year, semester: scope.semester, group: scope.group }
}

/** Accept an explicitly reviewed source record only at the matching board section.
 * The PDF filename may be shared (k00) across groups: the verified linking section
 * URL supplies group identity. Never mine a topic exclusion from generic prose. */
function verifiedTeachingScope(scope: any, courseId: string, url: string | null): TeachingScope | null {
  if (!scope || !url || scope.section_url !== url ||
      !/^\d{4}-\d{4}$/.test(courseId) ||
      scope.course_id !== courseId || !Number.isInteger(scope.academic_year) ||
      scope.academic_year < 2000 || !['A', 'B'].includes(scope.semester) ||
      typeof scope.group !== 'string' || !/^\d{2}$/.test(scope.group) ||
      !Number.isInteger(scope.page) || scope.page < 1) return null
  const topics = (value: unknown): string[] | null =>
    Array.isArray(value) && value.length <= 20 &&
    value.every(v => typeof v === 'string' && v.trim() && v.length <= 160)
      ? [...new Set(value.map(v => v.trim()))] : null
  const excluded = topics(scope.excluded_topics_he), reduced = topics(scope.reduced_topics_he)
  if (!excluded || !reduced || (!excluded.length && !reduced.length) ||
      excluded.some(v => reduced.includes(v))) return null
  try {
    const section = new URL(url), doc = new URL(scope.document_url)
    const key = courseId.replace('-', '')
    if (section.origin !== 'https://ims.tau.ac.il' ||
        section.pathname.toLowerCase() !== '/tal/syllabus/syllabus_l.aspx' ||
        section.searchParams.get('course') !== key + scope.group ||
        section.searchParams.get('year') !== String(scope.academic_year) ||
        doc.origin !== section.origin ||
        doc.pathname.toLowerCase() !== '/tal/scans/syllabus_download.aspx' ||
        doc.searchParams.get('kurs') !== key ||
        !new RegExp('^kr_syllabus_s' + scope.academic_year +
          (scope.semester === 'A' ? '1' : '2') + '_k(?:00|' + scope.group + ')_v[0-9]+\\.pdf$')
          .test(doc.searchParams.get('syllabus') ?? '') ||
        doc.hash !== '#page=' + scope.page) return null
  } catch { return null }
  return { course_id: scope.course_id, academic_year: scope.academic_year,
    semester: scope.semester, group: scope.group, section_url: url,
    document_url: scope.document_url, page: scope.page,
    excluded_topics_he: excluded, reduced_topics_he: reduced, exam_scope_status: 'unknown',
    interpretation: 'For this exact source section (not proof that the student is in that group or term), explicit teaching exclusions override the generic outline. Reduced topics have unspecified coverage; do not infer which subtopics were omitted. Teaching scope is not an exam announcement; verify current exam instructions before making claims about examination coverage.' }
}

export function boardSyllabusOf(raw: any): BoardSyllabus {
  const url = text(raw?.syllabus_url) ?? text(raw?.syllabus_source_url)
  const scope = verifiedAssessmentScope(raw, url)
  return {
    url,
    summary_he: substantive(text(raw?.syllabus_summary_he)),
    topics_he: [...new Set([...texts(raw?.syllabus_topics_he), ...texts(raw?.syllabus_ai_topics)])],
    assessment_he: text(raw?.syllabus_assessment_he),
    ...(scope ? { assessment_scope: scope } : {}),
    structure_he: text(raw?.syllabus_structure_he),
    prerequisites_he: texts(raw?.syllabus_prerequisites_he),
    complexity_notes_he: texts(raw?.syllabus_ai_complexity_notes),
  };
}

/** course param (8-digit course + 2-digit group) and year, read from the board's own syllabus URL. */
function urlParts(url: string): { course: string; year: number } | null {
  try {
    const params = new URL(url).searchParams;
    const course = (params.get('course') ?? '').replace(/\D/g, '');
    const year = Number(params.get('year'));
    return course.length >= 8 && Number.isInteger(year) && year > 0 ? { course, year } : null;
  } catch {
    return null;
  }
}

export class SyllabusReader {
  private readonly cache = new TtlCache<{ live: LiveSyllabus | null; reason: string | null }>();

  constructor(private readonly fetcher: HttpFetcher, private readonly config: CourseInsightConfig['syllabus'],
    /** Server-owned reviewed evidence only; never populated from a request or a board. */
    private readonly reviewedTeachingEvidence: readonly unknown[] = []) {}

  async read(courseId: string, board: BoardSyllabus): Promise<CourseSyllabus> {
    // A board field cannot mint trusted evidence, even if its URL and identity
    // look valid. Admit only an explicitly reviewed server-side record.
    const { teaching_scope: _discard, ...unscoped } = board;
    board = unscoped;
    const reviewed = this.reviewedTeachingEvidence
      .map(record => verifiedTeachingScope(record, courseId, board.url))
      .filter((record): record is TeachingScope => record !== null);
    // Multiple competing reviewed records for one section need review.
    if (reviewed.length === 1) board = { ...board, teaching_scope: reviewed[0] };
    const parts = board.url ? urlParts(board.url) : null;
    if (!this.config.enabled || !board.url || !parts) {
      return {
        course_id: courseId, board, live: null,
        live_unavailable_reason: !this.config.enabled ? 'disabled' : board.url ? 'unrecognized_syllabus_url' : 'no_syllabus_url',
      };
    }
    const { live, reason } = await this.cache.get(`${parts.course}:${parts.year}`, this.config.ttl_seconds,
      () => this.fetchLive(courseId, board.url as string, parts));
    return { course_id: courseId, board, live, live_unavailable_reason: reason };
  }

  private async fetchLive(courseId: string, boardUrl: string, parts: { course: string; year: number }) {
    let reason = 'no_syllabus_published';
    for (let back = 0; back <= this.config.lookback_years; back++) {
      const year = parts.year - back;
      const url = new URL(boardUrl);
      url.searchParams.set('year', String(year));
      let body = '';
      const capturing: HttpFetcher = async (target, opts) => {
        const res = await this.fetcher(target, opts);
        body = res.body;
        return res;
      };
      const result = await acquireSyllabus({
        institutionId: 'tau',
        courseId,
        academicYear: year,
        retrievedAt: new Date().toISOString(),
        url: url.toString(),
        config: { timeoutMs: this.config.timeout_ms, maxAttempts: 1 },
      }, capturing);
      if (result.status !== 'acquired') {
        reason = result.reason;
        // Only "nothing published for that year" is worth trying an earlier year for.
        if (result.reason !== 'no_syllabus_published') break;
        continue;
      }
      // Official cells sometimes trail into markup comments; keep the stated value only.
      const field = (label: string) => (result.document.labeledFields[label] ?? [])
        .map((value) => value.replace(/<!--[\s\S]*$/, '').replace(/\s+/g, ' ').trim())
        .filter(Boolean);
      const sections = extractContentSections(body);
      return {
        live: {
          academic_year: year,
          from_earlier_year: back > 0,
          source_url: result.document.sourceUrl,
          sections,
          lecturers: field('מרצה'),
          teaching_method: field('אופן ההוראה'),
          assignments_he: field('מטלות הקורס'),
          links: extractContentLinks(body, result.document.sourceUrl),
        },
        reason: null,
      };
    }
    return { live: null, reason };
  }
}
