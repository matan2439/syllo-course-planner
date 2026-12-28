import fs from 'node:fs';
import path from 'node:path';
import { buildCourseProfiles } from '../../api/ai/course_profile';
import { boardSyllabusOf, SyllabusReader } from '../../api/ai/course_insights/syllabus';

const cases = [
  ["mechanical_engineering", {
    "0542-1510": ["A", "01", "בחינה סופית"],
    "0542-1810": ["B", "01", "בחינה סופית"],
    "0542-1820": ["B", "01", "בחינה סופית"],
    "0509-1624": ["A", "01", "בחינה סופית ובוחן"],
    "0509-1646": ["A", "01", "בחינה סופית ובוחן"],
    "0542-1821": ["A", "01", "בחינה סופית"],
    "0509-1645": ["B", "01", "בחינה סופית ובוחן"],
    "0509-1647": ["B", "01", "בחינה סופית ובוחן"],
    "0509-2844": ["A", "01", "בחינה סופית"],
    "0509-1829": ["A", "01", "בחינה סופית"],
    "0509-2805": ["A", "01", "בחינה סופית"],
    "0509-2843": ["B", "12", "בחינה סופית"],
    "0512-1205": ["B", "01", "בחינה סופית"],
    "0542-2110": ["A", "01", "בחינה סופית"],
    "0542-2200": ["A", "01", "בחינה סופית"],
    "0542-2600": ["B", "02", "בחינה סופית"],
    "0542-3804": ["B", "01", "בחינה סופית"],
    "0581-1132": ["B", "01", "דוח מעבדה"],
  }],
  ["electrical_engineering", {
    "0509-1118": ["A", "01", "בחינה סופית ובוחן"],
    "0509-1724": ["A", "01", "בחינה סופית ובוחן"],
    "0509-2801": ["A", "01", "בחינה סופית"],
    "0509-2843": ["A", "01", "בחינה סופית"],
    "0509-1820": ["A", "01", "בחינה סופית"],
    "0509-1117": ["A", "01", "בחינה סופית"],
    "0509-1746": ["A", "01", "בחינה סופית ובוחן"],
    "0509-1745": ["B", "01", "בחינה סופית ובוחן"],
    "0509-2844": ["A", "01", "בחינה סופית"],
    "0509-1747": ["B", "04", "בחינה סופית ובוחן"],
    "0509-1829": ["B", "10", "בחינה סופית"],
    "0512-2510": ["B", "01", "בחינה סופית"],
    "0512-2532": ["B", "01", "בחינה סופית"],
    "0512-2830": ["A", "01", "בחינה סופית"],
    "0512-2832": ["A", "01", "בחינה סופית"],
    "0512-3561": ["B", "06", "בחינה סופית"],
  }],
] as const;

test.each(cases)('actual %s early board reaches course insights and preserves scope', async (program, records) => {
  const board = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../data/boards', program + '_years_1_2_2027.json'), 'utf-8'));
  const profiles = buildCourseProfiles(board, {});
  const fetcher = jest.fn();
  const reader = new SyllabusReader(fetcher, { enabled: false, lookback_years: 0, ttl_seconds: 1, timeout_ms: 1 });
  for (const [course, [semester, group, assignment]] of Object.entries(records)) {
    const profile = profiles.get(course)!;
    expect(profile.is_mandatory).toBe(true);
    const result = await reader.read(course, profile.syllabus_details!);
    expect(result.board.assessment_he).toContain(`קבוצה ${group} בלבד: ${assignment}.`);
    expect(result.board.assessment_he).toContain('משקל הציון ושאר הקבוצות לא אומתו');
    expect(result.board.assessment_scope).toEqual({ academic_year: 2026, semester, group });
    expect(result.board.url).toBe('https://ims.tau.ac.il/Tal/Syllabus/Syllabus_L.aspx?course=' + course.replace('-', '') + group + '&year=2026');
    expect(result.live).toBeNull();
  }
  expect(fetcher).not.toHaveBeenCalled();
});

test('assessment scope is not invented or accepted against a different course/group/year or URL', () => {
  const url = 'https://ims.tau.ac.il/Tal/Syllabus/Syllabus_L.aspx?course=0542151001&year=2026';
  const raw = { course_id: '0542-1510', syllabus_url: url, syllabus_source_url: url, syllabus_assessment_he: 'בחינה סופית',
    syllabus_assessment_scope: { academic_year: 2026, semester: 'A', group: '01' } };
  expect(boardSyllabusOf(raw).assessment_scope).toEqual(raw.syllabus_assessment_scope);
  for (const changed of [
    { course_id: '0542-1810' }, { syllabus_url: url.replace('year=2026','year=2025') },
    { syllabus_source_url: null }, { syllabus_assessment_scope: { ...raw.syllabus_assessment_scope, group: '02' } },
    { syllabus_assessment_scope: { ...raw.syllabus_assessment_scope, semester: 'other' } },
    { syllabus_assessment_scope: undefined },
  ]) expect(boardSyllabusOf({ ...raw, ...changed }).assessment_scope).toBeUndefined();
});
