import { createOfficialExamsHandler, discoverExamLinks, fetchOfficialExams, parseExamPage } from '../../api/ai/official-exams';
const term = { year: 2026, semester: 1 as const };
const id = '0542-4220';
const lookup = (group: string, semester = 1) => `<a href="javascript:open_win('Bhina_L.aspx?kurs=05424220&kv=${group}&sem=2026${semester}',600,400)" title="בחינה">בחינה</a>`;
const search = `<div>שנה"ל (2026/2027)</div><span>${id}</span>${lookup('01')}${lookup('02')}${lookup('03',2)}`;
const examPage = (group: string, date='08/02/2027') => `<div>מועדי בחינות</div><div>(2026/2027)</div><div>קורס: (${id}) קבוצה: ${group}</div><table><tr><th>מועד</th><th>תאריך</th><th>שעה</th><th>סוג מטלה</th></tr>
<tr><td>א</td><td>${date}</td><td>09:00</td><td>בחינה סופית</td></tr><tr><td>ב</td><td>05/03/2027</td><td>09:00</td><td>בחינה סופית</td></tr>
<tr><td>א</td><td>31/02/2027</td><td>09:00</td><td>בחינה סופית</td></tr><tr><td>א</td><td>12/03/2027</td><td>09:00</td><td>עבודה</td></tr></table>`;
const fakeFetch = jest.fn(async (url: string) => new Response(url.includes('search_l') ? search : examPage(url.includes('kv=01')?'01':'02')));
const source = 'https://ims.tau.ac.il/tal/kr/Bhina_L.aspx?kurs=05424220&kv=01&sem=20261';

test('discovers exact term group links, rejecting other academic years and semesters', () => {
  expect(discoverExamLinks(search, id, term).links.map(l=>l.groupId)).toEqual(['01','02']);
  expect(discoverExamLinks(search, id, {...term,semester:2}).links.map(l=>l.groupId)).toEqual(['03']);
  expect(discoverExamLinks(search,id,{...term,year:2027}).valid).toBe(false);
});
test('exam parser requires matching course/group/year and published row; duration is never invented', () => {
  expect(parseExamPage(examPage('01'),id,'01',term,source)).toEqual([
    { courseId:id,groupIds:['01'],kind:'a',date:'2027-02-08',start:'09:00',sourceUrls:[source] },
    { courseId:id,groupIds:['01'],kind:'b',date:'2027-03-05',start:'09:00',sourceUrls:[source] },
  ]);
  expect(parseExamPage(examPage('02'),id,'01',term,source)).toBeNull();
  expect(parseExamPage(examPage('01'), '0542-4123','01',term,source)).toBeNull();
  expect(parseExamPage(examPage('01').replace('(2026/2027)','(2025/2026)'),id,'01',term,source)).toBeNull();
});
test('combines identical sittings but preserves differing group dates, missing source marked partial', async () => {
  const result = await fetchOfficialExams([id],term,fakeFetch as any);
  expect(result.courses[0]).toMatchObject({status:'published',exams:[
    {kind:'a',date:'2027-02-08',groupIds:['01','02']},{kind:'b',date:'2027-03-05',groupIds:['01','02']},
  ]});
  const alternate = await fetchOfficialExams([id],term, (async (url:string) => new Response(url.includes('search')?search:examPage(url.includes('kv=01')?'01':'02',url.includes('kv=01')?'08/02/2027':'09/02/2027'))) as any);
  expect(alternate.courses[0].exams.filter(e=>e.kind==='a').map(e=>e.date)).toEqual(['2027-02-08','2027-02-09']);
  const partial = await fetchOfficialExams([id],term, (async (url:string)=>
    url.includes('kv=02')?new Response('',{status:503}):new Response(url.includes('search')?search:examPage('01'))) as any);
  expect(partial.courses[0].status).toBe('partial');
  expect(partial.courses[0].exams).toHaveLength(2);
});
test('unverified request is rejected before fetching and valid response is bounded to the exact term', async () => {
  const f = jest.fn(fakeFetch);
  const handler = createOfficialExamsHandler(f as any);
  const res: any = {status: jest.fn().mockReturnThis(),json: jest.fn(),setHeader: jest.fn()};
  const base = {program:'mechanical_engineering_2027',year:'2026',semester:'1',courses:id};
  await handler({method:'GET',query:{...base,program:'foreign:degree_2027'}} as any,res);
  expect(res.status).toHaveBeenLastCalledWith(404);
  await handler({method:'GET',query:{...base,courses:'../example'}} as any,res);
  expect(res.status).toHaveBeenLastCalledWith(400); expect(f).not.toHaveBeenCalled();
  await handler({method:'GET',query:base} as any,res);
  expect(res.status).toHaveBeenLastCalledWith(200);
  expect(res.json).toHaveBeenLastCalledWith(expect.objectContaining({year:2026,semester:1}));
  expect(f).toHaveBeenCalledTimes(3);
});

test('coalesces identical concurrent lookups and serves complete warm cache without extra official requests',async()=>{
  const f=jest.fn(fakeFetch);
  const handler=createOfficialExamsHandler(f as any);
  const req={method:'GET',query:{program:'mechanical_engineering_2027',year:'2026',semester:'1',courses:id}} as any;
  const res=()=>({status:jest.fn().mockReturnThis(),json:jest.fn(),setHeader:jest.fn()}) as any;
  const a=res(),b=res();
  await Promise.all([handler(req,a),handler(req,b)]);
  expect(f).toHaveBeenCalledTimes(3);
  expect(a.json.mock.calls[0][0]).toEqual(b.json.mock.calls[0][0]);
  await handler(req,res());
  expect(f).toHaveBeenCalledTimes(3);
});

test('a warm instance refuses new distinct batches while four are pending',async()=>{
  let release!:()=>void;
  const gate=new Promise<void>(r=>release=r);
  const f=jest.fn(async()=>{await gate;return new Response('',{status:503})});
  const handler=createOfficialExamsHandler(f as any);
  const req=(courseId:string)=>({method:'GET',query:{program:'mechanical_engineering_2027',year:'2026',semester:'1',courses:courseId}}) as any;
  const res=()=>({status:jest.fn().mockReturnThis(),json:jest.fn(),setHeader:jest.fn()}) as any;
  const running=['0542-0001','0542-0002','0542-0003','0542-0004'].map(x=>handler(req(x),res()));
  const extra=res();
  await handler(req('0542-0005'),extra);
  expect(extra.status).toHaveBeenCalledWith(429);
  expect(f).toHaveBeenCalledTimes(4);
  release();await Promise.all(running);
});

test('official exam mode is served through the existing public schedule function, never bid-it', async () => {
  const original = global.fetch;
  const f = jest.fn(fakeFetch);
  global.fetch = f as any;
  try {
    const { default: sharedHandler } = await import('../../api/ai/schedule-groups');
    const res: any = { status: jest.fn().mockReturnThis(), json: jest.fn(), setHeader: jest.fn() };
    await sharedHandler({ method: 'GET', query: { mode: 'official-exams', program: 'mechanical_engineering_2027', year: '2026', semester: '1', courses: id } } as any, res);
    expect(res.status).toHaveBeenLastCalledWith(200);
    expect(res.json).toHaveBeenLastCalledWith(expect.objectContaining({ institution: 'tau', year: 2026, semester: 1 }));
    expect(f).toHaveBeenCalledTimes(3);
    for(const [url] of f.mock.calls) expect(url).toMatch(/^https:\/\/ims\.tau\.ac\.il\//);
  } finally { global.fetch = original; }
});

test('production function count is unchanged; official exams shares the existing entrypoint', () => {
  const config = require('../../vercel.json');
  expect(config.builds.filter((b: any) => b.src === 'api/ai/schedule-groups.ts')).toHaveLength(1);
  expect(config.builds.some((b: any) => b.src === 'api/ai/official-exams.ts')).toBe(false);
  expect(config.rewrites.some((r: any) => r.source === '/api/ai/official-exams')).toBe(false);
});
