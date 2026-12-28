/** Public, read-only TAU exam dates. Discover exam links from the exact year's
 * official course page; never guess a group or a date, or use bid-it as evidence. */
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getProgramEntry, isServableProgramId } from '../../shared/programs';
import { programIdOfBoard } from '../../shared/planner/window_board';
import { officialExamSchema, type OfficialExam, type OfficialExamResponse } from '../../shared/planner/official-exams';

const ROOT = 'https://ims.tau.ac.il/tal/kr/';
const MAX_COURSES = 12, MAX_GROUPS = 6;
type Term = { year: number; semester: 1 | 2 };
type Outcome = OfficialExamResponse['courses'][number];
const text = (html: string) => html.replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi, '')
  .replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;|&#xA0;|\u00a0/gi, ' ').replace(/\s+/g, ' ').trim();
const courseUrl = (id: string, year: number) => new URL(`search_l.aspx?course_num=${id.replace('-', '')}&year=${year}`, ROOT).href;
const matchingYear = (html: string, year: number) => text(html).includes(`(${year}/${year + 1})`);

/** Only links in the official markup for the requested course + term. */
export function discoverExamLinks(html: string, id: string, term: Term): { valid: boolean; links: Array<{groupId: string; url: string}> } {
  if (!matchingYear(html, term.year) || !text(html).includes(id)) return { valid: false, links: [] };
  const links = new Map<string, string>();
  for (const m of html.matchAll(/open_win\(\s*['"](Bhina_L\.aspx\?[^'"]+)['"]/gi)) {
    const url = new URL(m[1].replace(/&amp;/g, '&'), ROOT);
    const groupId = url.searchParams.get('kv') ?? '';
    if (url.origin !== 'https://ims.tau.ac.il' || url.pathname.toLowerCase() !== '/tal/kr/bhina_l.aspx'
        || url.searchParams.get('kurs') !== id.replace('-', '')
        || url.searchParams.get('sem') !== String(term.year * 10 + term.semester)
        || !/^\d{2,3}$/.test(groupId)) continue;
    links.set(groupId, new URL(`Bhina_L.aspx?kurs=${id.replace('-', '')}&kv=${groupId}&sem=${term.year * 10 + term.semester}`, ROOT).href);
  }
  return { valid: true, links: [...links].map(([groupId, url]) => ({ groupId, url })) };
}

export function parseExamPage(html: string, courseId: string, groupId: string, term: Term, url: string): OfficialExam[] | null {
  const content = text(html);
  // The official detail page does not state the semester in its heading.
  // The term is verified by the link discovered on the official course page.
  if (!matchingYear(html, term.year) || !content.includes(`(${courseId})`) ||
      !new RegExp('קבוצה:\\s*' + groupId + '(?!\\d)').test(content) ||
      !content.includes('מועדי בחינות')) return null;
  let table = false;
  const exams: OfficialExam[] = [];
  for (const row of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...row[1].matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(m => text(m[1]));
    if (cells.join('|') === 'מועד|תאריך|שעה|סוג מטלה') { table = true; continue; }
    if (!table || cells.length !== 4) continue;
    const [sitting, dateRaw, time, task] = cells;
    if (!/בחינה|מבחן/.test(task) || /בוטל|ביטול/.test(task)) continue;
    const d = /^(\d{2})\/(\d{2})\/(20\d{2})$/.exec(dateRaw);
    if (!d || ![term.year, term.year + 1].includes(Number(d[3]))) continue;
    const result = officialExamSchema.safeParse({
      courseId, groupIds: [groupId], kind: sitting === 'א' ? 'a' : sitting === 'ב' ? 'b' : 'other',
      date: `${d[3]}-${d[2]}-${d[1]}`, start: /^\d{1,2}:\d{2}$/.test(time) ? time.padStart(5, '0') : null,
      sourceUrls: [url],
    });
    if (result.success) exams.push(result.data);
  }
  return table ? exams : null;
}

function collapse(exams: OfficialExam[]): OfficialExam[] {
  const byTime = new Map<string, OfficialExam>();
  for (const e of exams) {
    const key = [e.courseId, e.kind, e.date, e.start].join(':');
    const old = byTime.get(key);
    if (!old) byTime.set(key, e);
    else {
      old.groupIds = [...new Set([...old.groupIds, ...e.groupIds])].sort();
      old.sourceUrls = [...new Set([...old.sourceUrls, ...e.sourceUrls])];
    }
  }
  return [...byTime.values()].sort((a,b) => (a.date + (a.start ?? '')).localeCompare(b.date + (b.start ?? '')));
}

async function readHtml(url: string, fetchImpl: typeof fetch, signal: AbortSignal): Promise<string> {
  const res = await fetchImpl(url, { redirect: 'error', signal, headers: { Accept: 'text/html' } });
  if (!res.ok) throw new Error('UPSTREAM');
  const html = await res.text();
  if (html.length > 1_000_000) throw new Error('OVERSIZE');
  return html;
}

export async function fetchOfficialExams(ids: string[], term: Term, fetchImpl: typeof fetch = fetch,
  signal: AbortSignal = AbortSignal.timeout(14000)): Promise<OfficialExamResponse> {
  const courses: Outcome[] = new Array(ids.length);
  // At most three concurrent source requests. Each course/group scan is bounded.
  let cursor = 0;
  async function worker() {
    while (cursor < ids.length) {
      const i = cursor++; const courseId = ids[i]; const sourceUrl = courseUrl(courseId, term.year);
      const row: Outcome = { courseId, sourceUrl, status: 'unavailable', exams: [] };
      courses[i] = row;
      try {
        const discovery = discoverExamLinks(await readHtml(sourceUrl, fetchImpl, signal), courseId, term);
        if (!discovery.valid) continue;
        if (!discovery.links.length) { row.status = 'not_published'; continue; }
        let missing = discovery.links.length > MAX_GROUPS;
        const exams: OfficialExam[] = [];
        for (const link of discovery.links.slice(0, MAX_GROUPS)) {
          try {
            const parsed = parseExamPage(await readHtml(link.url, fetchImpl, signal), courseId, link.groupId, term, link.url);
            if (parsed === null || !parsed.length) missing = true;
            else exams.push(...parsed);
          } catch { missing = true; }
        }
        row.exams = collapse(exams);
        row.status = row.exams.length ? (missing ? 'partial' : 'published') : 'not_published';
        if (missing && !row.exams.length) row.status = 'unavailable';
      } catch { /* mark this course unavailable; don't lose other courses */ }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, ids.length) }, worker));
  return { institution: 'tau', ...term, checkedAt: new Date().toISOString(), courses };
}

export function createOfficialExamsHandler(fetchImpl: typeof fetch = fetch) {
  // A small warm-instance cache and coalescing prevent repeat requests from
  // multiplying upstream traffic. This is not a global WAF/rate limit.
  const cache = new Map<string, {expires: number; data: OfficialExamResponse}>();
  const inFlight = new Map<string, Promise<OfficialExamResponse>>();
  const cacheable = (r: OfficialExamResponse) => r.courses.every(c => c.status !== 'unavailable' && c.status !== 'partial');
  return async (req: VercelRequest, res: VercelResponse) => {
    if (req.method !== 'GET') { res.status(405).json({error: 'METHOD_NOT_ALLOWED'}); return; }
    const { program, year, semester, courses } = req.query;
    const entry = typeof program === 'string' ? getProgramEntry(programIdOfBoard(program)) : null;
    if (!entry || entry.institution !== 'tau' || !isServableProgramId(program as string)) { res.status(404).json({ error: 'NO_OFFICIAL_SOURCE' }); return; }
    const currentYear = new Date().getUTCFullYear();
    if (typeof year !== 'string' || !/^20\d{2}$/.test(year) || +year < currentYear - 8 || +year > currentYear + 6
        || (semester !== '1' && semester !== '2') || typeof courses !== 'string') {
      res.status(400).json({error: 'INVALID_TERM'}); return;
    }
    const ids = [...new Set(courses.split(','))].sort();
    if (!ids.length || ids.length > MAX_COURSES || ids.some(id => !/^\d{4}-\d{4}$/.test(id))) {
      res.status(400).json({error: 'INVALID_COURSES'}); return;
    }
    const key = [year, semester, ids.join(',')].join('|');
    const saved = cache.get(key);
    if (saved && saved.expires > Date.now()) {
      // CDN age must not extend the source freshness window.
      res.setHeader('Cache-Control', `public, s-maxage=${Math.max(0, Math.floor((saved.expires - Date.now()) / 1000))}`);
      res.status(200).json(saved.data); return;
    }
    cache.delete(key);
    let pending = inFlight.get(key);
    if (!pending) {
      if (inFlight.size >= 4) {
        res.setHeader('Cache-Control', 'no-store'); res.setHeader('Retry-After', '15');
        res.status(429).json({error: 'TRY_LATER'}); return;
      }
      pending = fetchOfficialExams(ids, { year: +year, semester: semester === '1' ? 1 : 2 }, fetchImpl);
      inFlight.set(key, pending);
    }
    try {
      const result = await pending;
      if (cacheable(result)) {
        if (cache.size >= 128 && !cache.has(key)) cache.delete(cache.keys().next().value!);
        cache.set(key, {expires: Date.parse(result.checkedAt) + 900_000, data: result});
      }
      res.setHeader('Cache-Control', cacheable(result) ? 'public, s-maxage=900' : 'no-store');
      res.status(200).json(result);
    } finally {
      if (inFlight.get(key) === pending) inFlight.delete(key);
    }
  };
}
export default createOfficialExamsHandler((...args) => fetch(...args));
