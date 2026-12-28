import type {
  ScheduleGroupsResponse,
  CourseSearchResponse,
} from '../../../shared/planner/schedule';
import { hasTauAcademicSources } from '../../../shared/programs';

export async function fetchScheduleGroups(
  courseIds: string[],
  semester: 1 | 2,
  fetchImpl: typeof fetch = fetch,
  programId?: string,
): Promise<ScheduleGroupsResponse> {
  if (programId !== undefined && !hasTauAcademicSources(programId)) throw new Error('NO_SCHEDULE_SOURCE');
  const params = new URLSearchParams({ semester: String(semester), courses: courseIds.join(',') });
  if (programId !== undefined) params.set('program', programId);
  const res = await fetchImpl(`/api/ai/schedule-groups?${params.toString()}`);
  if (!res.ok) throw new Error(`schedule-groups request failed: ${res.status}`);
  return res.json();
}

export async function fetchCourseSearch(
  query: string,
  semester: 1 | 2,
  fetchImpl: typeof fetch = fetch,
  programId?: string,
): Promise<CourseSearchResponse> {
  if (programId !== undefined && !hasTauAcademicSources(programId)) throw new Error('NO_SCHEDULE_SOURCE');
  const params = new URLSearchParams({ search: query, semester: String(semester) });
  if (programId !== undefined) params.set('program', programId);
  const res = await fetchImpl(`/api/ai/schedule-groups?${params.toString()}`);
  if (!res.ok) throw new Error(`schedule-groups search failed: ${res.status}`);
  return res.json();
}
