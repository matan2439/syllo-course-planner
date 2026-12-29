/** Actual handler boundary rehearsal. Meter always refuses; no provider or DB is called. */
jest.mock('../../api/ai/agent/course_advisor', () => ({ streamCourseAdvisor: jest.fn() }));
jest.mock('../../api/ai/metering', () => ({
  ...jest.requireActual('../../api/ai/metering'),
  openMeteredOperation: jest.fn(async () => ({refused:'unavailable'})),
}));
import courseHandler from '../../api/ai/course-planner';
import { createConversationHandler } from '../../api/ai/conversation';
import { openMeteredOperation } from '../../api/ai/metering';
import { streamCourseAdvisor } from '../../api/ai/agent/course_advisor';

function response() {
  const res = {
    statusCode: 200,
    body: undefined as unknown,
    status(code: number) { this.statusCode=code; return this; },
    json(body: unknown) { this.body=body; return this; },
    setHeader() {},
  };
  return res;
}
const session_token='5dbda0de-bfa7-4f38-9f45-2f13ae81e267';
const program_id='mechanical_engineering_2027';

test('actual conversation rejects a proposed mode/quote on old strict schema; old request passes only endpoint/model to legacy meter', async()=>{
  const runAgent=jest.fn();
  const meter=jest.mocked(openMeteredOperation);
  meter.mockClear();
  const handler=createConversationHandler({resolveModel:()=>({model:{} as any,name:'fixture-only'}),openMeter:meter,runAgent:runAgent as any});
  const body={program_id,session_token,board_version:null,academic_status_digest:'as_4',preference_digest:'pref_4',transcript:[{role:'user',text:'Fixture'}]};
  const invalid=response();
  await handler({method:'POST',body:{...body,mode:'degree_plan',quote_id:'q'}} as any,invalid as any);
  expect(invalid.statusCode).toBe(400);
  expect(meter).not.toHaveBeenCalled();
  const accepted=response();
  await handler({method:'POST',body} as any,accepted as any);
  expect(accepted.statusCode).toBe(503);
  expect(meter.mock.calls[0][2]).toEqual({endpoint:'conversation',model:'fixture-only'});
  expect(runAgent).not.toHaveBeenCalled();
});

test('actual course-planner legacy meter receives no trusted mode/quote even when raw request adds them', async()=>{
  const old={...process.env};
  try {
    process.env.VERCEL_ENV='production';
    process.env.OPENAI_API_KEY='unit-test-placeholder-no-network';
    const meter=jest.mocked(openMeteredOperation);
    meter.mockClear();
    const res=response();
    await courseHandler({method:'POST',headers:{},body:{program_id,session_token,message:'Fixture',
      plan_context:{semesters:[]},mode:'degree_plan',quote_id:'forged'}} as any,res as any);
    expect(res.statusCode).toBe(503);
    expect(meter.mock.calls[0][2]).toEqual({endpoint:'course-planner',model:expect.any(String)});
    expect(streamCourseAdvisor).not.toHaveBeenCalled();
  }finally{process.env=old;}
});
