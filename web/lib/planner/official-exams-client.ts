import { officialExamResponseSchema, type OfficialExamResponse } from '../../../shared/planner/official-exams';
import type { SemesterTerm } from '../../../shared/planner/schedule';
import { hasTauAcademicSources } from '../../../shared/programs';

export async function fetchOfficialExamDates(programId: string, term: SemesterTerm, courseIds: string[], fetchImpl: typeof fetch = fetch): Promise<OfficialExamResponse> {
  if (!hasTauAcademicSources(programId)) throw new Error('EXAMS_UNAVAILABLE');
  const chunks: string[][] = [];
  for (let i=0; i<courseIds.length; i+=12) chunks.push(courseIds.slice(i,i+12));
  const results: OfficialExamResponse[] = [];
  for (const chunk of chunks) {
    const params = new URLSearchParams({ mode: 'official-exams', program: programId, year: String(term.year), semester: String(term.semester), courses: chunk.join(',') });
    const response = await fetchImpl('/api/ai/schedule-groups?' + params);
    if (!response.ok) throw new Error('EXAMS_UNAVAILABLE');
    const data = officialExamResponseSchema.parse(await response.json());
    // Do not accept a stale/mismatched course, year or semester response.
    if (data.year !== term.year || data.semester !== term.semester ||
      data.courses.map(c=>c.courseId).sort().join(',') !== [...chunk].sort().join(',') ||
      data.courses.some(c=>c.exams.some(e=>e.courseId !== c.courseId))) throw new Error('EXAM_SCOPE_MISMATCH');
    results.push(data);
  }
  return { institution: 'tau', ...term, checkedAt: results.map(r=>r.checkedAt).sort()[0] ?? new Date().toISOString(), courses: results.flatMap(r=>r.courses) };
}
