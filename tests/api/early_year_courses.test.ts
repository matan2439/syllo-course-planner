import { earlyYearCoursesFor, earlyYearHoursById } from '../../shared/planner/early_year_courses';
import { PROGRAM_REGISTRY } from '../../shared/programs';
import standard from '../../data/config/early_year_courses.json';
import preview from '../../data/config/preview_early_year_courses.json';

const flag = process.env.NEXT_PUBLIC_ENABLE_EE_PLANNER;
const previewFlag = process.env.NEXT_PUBLIC_EDITABLE_DEGREE_PREVIEWS;
const vercelEnv = process.env.VERCEL_ENV;
const publicVercelEnv = process.env.NEXT_PUBLIC_VERCEL_ENV;
beforeEach(() => {
  delete process.env.NEXT_PUBLIC_EDITABLE_DEGREE_PREVIEWS;
  delete process.env.VERCEL_ENV;
  delete process.env.NEXT_PUBLIC_VERCEL_ENV;
});
afterEach(() => {
  if (flag === undefined) delete process.env.NEXT_PUBLIC_ENABLE_EE_PLANNER;
  else process.env.NEXT_PUBLIC_ENABLE_EE_PLANNER = flag;
  for (const [key, value] of Object.entries({ NEXT_PUBLIC_EDITABLE_DEGREE_PREVIEWS: previewFlag, VERCEL_ENV: vercelEnv, NEXT_PUBLIC_VERCEL_ENV: publicVercelEnv })) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test('public EE planner recognizes all 21 official early mandatory completions', () => {
  delete process.env.NEXT_PUBLIC_ENABLE_EE_PLANNER;
  const courses = earlyYearCoursesFor('electrical_engineering_2027');
  expect(courses).toHaveLength(21);
  expect(new Set(courses.map((c) => c.courseId)).size).toBe(21);
  expect(earlyYearCoursesFor('electrical_engineering_years_1_2_2027')).toEqual(courses);
  expect(earlyYearHoursById('electrical_engineering_2027'))
    .toEqual(Object.fromEntries(courses.map((c) => [c.courseId, c.weeklyHours])));
  // EE is live: an older catalog year of the same family falls back to the
  // live 2027 early-year index, exactly like mechanical.
  expect(earlyYearCoursesFor('electrical_engineering_2025')).toEqual(courses);
  for (const draft of PROGRAM_REGISTRY.filter((p) => p.status === 'draft')) {
    expect(earlyYearCoursesFor(draft.id)).toEqual([]);
  }
});

test.each(['0', '1'])('ME stays on its standard index with flag %s', (value) => {
  process.env.NEXT_PUBLIC_ENABLE_EE_PLANNER = value;
  expect(earlyYearCoursesFor('mechanical_engineering_2027')).toEqual(standard.mechanical_engineering_2027);
  expect(earlyYearCoursesFor('mechanical_engineering_years_1_2_2027')).toEqual(standard.mechanical_engineering_2027);
});

test('known EE entrepreneurship minor never inherits live parent courses or hours', () => {
  const id = 'electrical_engineering_entrepreneurship_2027';
  const window = 'electrical_engineering_entrepreneurship_years_1_2_2027';
  for (const key of [id, window]) {
    expect(earlyYearCoursesFor(key)).toEqual([]);
    expect(earlyYearHoursById(key)).toEqual({});
  }
  process.env.NEXT_PUBLIC_EDITABLE_DEGREE_PREVIEWS = id;
  // Even explicit preview cannot invent a preview board or borrow its parent.
  expect(earlyYearCoursesFor(id)).toEqual([]);
  expect(earlyYearCoursesFor(window)).toEqual([]);
  expect(earlyYearCoursesFor('unregistered_program_2027')).toEqual([]);
  expect(earlyYearCoursesFor('electrical_engineering_2025')).toEqual(standard.electrical_engineering_2027);
});

test('explicit IE preview uses its own index, not standard, and production closes it', () => {
  const id = 'industrial_engineering_2027';
  const window = 'industrial_engineering_years_1_2_2027';
  expect(earlyYearCoursesFor(id)).toEqual([]);
  process.env.NEXT_PUBLIC_EDITABLE_DEGREE_PREVIEWS = id;
  expect(earlyYearCoursesFor(id)).toEqual(preview.industrial_engineering_2027);
  expect(earlyYearCoursesFor(window)).toEqual(preview.industrial_engineering_2027);
  process.env.VERCEL_ENV = 'production';
  expect(earlyYearCoursesFor(id)).toEqual([]);
  expect(earlyYearHoursById(window)).toEqual({});
});
