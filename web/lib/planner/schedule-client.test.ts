import { fetchScheduleGroups, fetchCourseSearch } from './schedule-client';
import type { ScheduleGroupsResponse, CourseSearchResponse } from '../../../shared/planner/schedule';

function fakeFetch(body: unknown, ok = true) {
  return jest.fn().mockResolvedValue({
    ok,
    status: ok ? 200 : 500,
    json: async () => body,
  }) as unknown as typeof fetch;
}

describe('fetchScheduleGroups', () => {
  test('requests semester + comma-joined course ids', async () => {
    const body: ScheduleGroupsResponse = { semester: 1, courses: [], source: 'bidit', fetchedAt: 't' };
    const fetchImpl = fakeFetch(body);
    const result = await fetchScheduleGroups(['0542-2400', '0512-4266'], 1, fetchImpl);
    expect(result).toEqual(body);
    const [url] = (fetchImpl as jest.Mock).mock.calls[0];
    expect(url).toContain('/api/ai/schedule-groups?');
    expect(url).toContain('semester=1');
    expect(url).toContain('courses=0542-2400%2C0512-4266');
  });

  test('throws on a non-ok response', async () => {
    const fetchImpl = fakeFetch({}, false);
    await expect(fetchScheduleGroups(['0542-2400'], 1, fetchImpl)).rejects.toThrow();
  });
});

describe('fetchCourseSearch', () => {
  test('requests search text + semester', async () => {
    const body: CourseSearchResponse = { results: [], source: 'bidit', fetchedAt: 't' };
    const fetchImpl = fakeFetch(body);
    const result = await fetchCourseSearch('תכן', 1, fetchImpl);
    expect(result).toEqual(body);
    const [url] = (fetchImpl as jest.Mock).mock.calls[0];
    expect(url).toContain('search=');
    expect(url).toContain('semester=1');
  });
});

test('scope is forwarded for TAU and unsupported institutions never fetch matching TAU course IDs', async () => {
  const groupFetch = fakeFetch({ semester: 1, courses: [], source: 'bidit', fetchedAt: 't' });
  const searchFetch = fakeFetch({ results: [], source: 'bidit', fetchedAt: 't' });
  await fetchScheduleGroups(['0542-4220'], 1, groupFetch, 'mechanical_engineering_2027');
  await fetchCourseSearch('0542-4220', 1, searchFetch, 'electrical_engineering_years_1_2_2027');
  expect((groupFetch as jest.Mock).mock.calls[0][0]).toContain('program=mechanical_engineering_2027');
  expect((searchFetch as jest.Mock).mock.calls[0][0]).toContain('program=electrical_engineering_years_1_2_2027');
  const f = fakeFetch({});
  for (const id of ['alpha:engineering_2027','beta:engineering_2027','unknown_2027']) {
    await expect(fetchScheduleGroups(['0542-4220'], 1, f, id)).rejects.toThrow('NO_SCHEDULE_SOURCE');
    await expect(fetchCourseSearch('0542-4220', 1, f, id)).rejects.toThrow('NO_SCHEDULE_SOURCE');
  }
  expect(f).not.toHaveBeenCalled();
});
