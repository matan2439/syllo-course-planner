import { createDraftQuote, recheckDraftQuote, boundDraftAttempt, settleDraftExposure, draftNominalEconomics,
  DRAFT_CREDIT_CAP_NANO_USD, DRAFT_TIER_POLICY, DRAFT_TIERS, DRAFT_RATE_CARD,
  draftAllowanceNotice, draftAllowanceEconomics, draftIllustrativeGrossFloorCents, draftIllustrativeOfferEconomics, DRAFT_ACTIONS, type Action, type DraftGrant, type DraftQuote, type ServerSelection, type Tier } from '../../api/billing/tier_quote_draft';

const digest = 'a'.repeat(64);
const select = (requestedMode: unknown, endpoint = 'conversation'): ServerSelection =>
  ({ verifiedOwnerId: 'owner', endpoint, requestedMode, requestDigest: digest });
const grant = (tier: Tier, overrides: Partial<DraftGrant> = {}): DraftGrant => ({
  lotId: 'lot', paymentId: 'payment', ownerId: 'owner', linkedPaymentOwnerId: 'owner',
  linkedPaymentLotId: 'lot', sourceClass: 'purchased', environment: 'production',
  paidAndEligible: true, rightsVersion: DRAFT_TIER_POLICY, packageId: DRAFT_TIERS[tier].packageId,
  availableCredits: DRAFT_TIERS[tier].balance, tier, ...overrides,
});
const quoteFor = (mode: unknown, tier: Tier, endpoint = 'conversation'): DraftQuote => {
  const result = createDraftQuote(select(mode, endpoint), [grant(tier)], 'quote', 100);
  if (!result.ok) throw new Error(result.reason);
  return result.value;
};

describe('review-only cumulative tiers, no existing rights reinterpretation', () => {
  test.each([
    ['basic','course_advice','course-planner',1], ['semester','course_advice','course-planner',1],
    ['semester','semester_plan','conversation',2], ['degree','course_advice','course-planner',1],
    ['degree','semester_plan','conversation',2], ['degree','degree_plan','conversation',3],
    ['degree','degree_scenario','conversation',4],
  ] as const)('%s includes %s at provisional %s mode', (tier,mode,endpoint,credits) => {
    expect(quoteFor(mode,tier,endpoint)).toMatchObject({tier,endpoint,mode,credits,maxProviderNanoUsd:credits*DRAFT_CREDIT_CAP_NANO_USD});
  });
  test('unknown, missing, or mode routed through wrong endpoint fails closed', () => {
    expect(createDraftQuote(select(undefined),[grant('degree')],'q',1)).toMatchObject({ok:false,reason:'mode_not_supported'});
    expect(createDraftQuote(select('toString'),[grant('degree')],'q',1)).toMatchObject({ok:false,reason:'mode_not_supported'});
    expect(createDraftQuote(select('degree_plan','course-planner'),[grant('degree')],'q',1)).toMatchObject({ok:false,reason:'mode_endpoint_mismatch'});
    expect(createDraftQuote(select('course_advice','conversation'),[grant('degree')],'q',1)).toMatchObject({ok:false,reason:'mode_endpoint_mismatch'});
  });
  test('direct route or lower tier cannot escalate and no legacy access is silently repriced', () => {
    expect(createDraftQuote(select('semester_plan'),[grant('basic')],'q',1)).toMatchObject({ok:false,reason:'no_draft_entitlement'});
    expect(createDraftQuote(select('degree_plan'),[grant('semester')],'q',1)).toMatchObject({ok:false,reason:'no_draft_entitlement'});
    expect(createDraftQuote(select('course_advice','course-planner'),[grant('degree',{rightsVersion:'legacy-v2'})],'q',1)).toMatchObject({ok:false,reason:'no_draft_entitlement'});
  });
  test.each([
    {ownerId:'other'}, {linkedPaymentOwnerId:'other'}, {linkedPaymentLotId:'other'}, {paidAndEligible:false},
    {sourceClass:'internal'}, {sourceClass:'promotional'}, {sourceClass:'subscription'}, {environment:'sandbox'},
    {packageId:'credits_small'}, {availableCredits:-1},
  ] as Partial<DraftGrant>[])('rejects invalid provenance/rights %j', overrides => {
    expect(createDraftQuote(select('degree_plan'),[grant('degree',overrides)],'q',1)).toMatchObject({ok:false,reason:'no_draft_entitlement'});
  });
  test('whole eligible lot required; no exhausted high-tier rights or topup bypass',() => {
    const twoSmall=grant('degree',{availableCredits:2});
    const result=createDraftQuote(select('degree_scenario'),[twoSmall,grant('degree',{lotId:'two',linkedPaymentLotId:'two',paymentId:'second',availableCredits:2}),grant('basic',{lotId:'basic-lot',linkedPaymentLotId:'basic-lot',paymentId:'basic-payment',availableCredits:10})],'q',1);
    expect(result).toMatchObject({ok:false,reason:'insufficient_eligible_balance'});
  });
  test('duplicate lot projections fail closed before selection',()=>{
    expect(createDraftQuote(select('degree_plan'),[grant('degree'),grant('degree')],'q',1)).toMatchObject({ok:false,reason:'invalid_context'});
  });
  test('quote rechecks exact owner, request digest, mode, payment & lot balance before reserve',()=>{
    const q=quoteFor('semester_plan','semester');
    const s=select('semester_plan');
    expect(recheckDraftQuote(q,s,[grant('semester')],101,false)).toEqual({ok:true,value:q});
    expect(recheckDraftQuote(q,s,[grant('semester')],101,true)).toMatchObject({ok:false,reason:'quote_already_used'});
    expect(recheckDraftQuote(q,s,[grant('semester')],q.expiresAtMs,false)).toMatchObject({ok:false,reason:'quote_expired'});
    expect(recheckDraftQuote(q,{...s,verifiedOwnerId:'other'},[grant('semester')],101,false)).toMatchObject({ok:false,reason:'quote_mismatch'});
    expect(recheckDraftQuote(q,{...s,requestDigest:'b'.repeat(64)},[grant('semester')],101,false)).toMatchObject({ok:false,reason:'quote_mismatch'});
    expect(recheckDraftQuote(q,{...s,requestedMode:'degree_plan'},[grant('degree')],101,false)).toMatchObject({ok:false,reason:'quote_mismatch'});
    expect(recheckDraftQuote(q,s,[grant('semester',{paidAndEligible:false})],101,false)).toMatchObject({ok:false,reason:'no_draft_entitlement'});
    expect(recheckDraftQuote(q,s,[grant('semester',{availableCredits:1})],101,false)).toMatchObject({ok:false,reason:'insufficient_eligible_balance'});
    expect(recheckDraftQuote(q,s,[grant('semester'),grant('semester')],101,false)).toMatchObject({ok:false,reason:'no_draft_entitlement'});
  });
});

describe('whole-operation provider envelope: calculation only',()=>{
  const quote=quoteFor('course_advice','degree','course-planner');
  const args={quote,model:DRAFT_RATE_CARD.model,serviceTier:DRAFT_RATE_CARD.serviceTier,
    rateCardId:DRAFT_RATE_CARD.id,countedInput:32_000,requestedOutput:4096,attemptId:'a1',
    wireDigest:digest,commitments:[]} as const;
  test('pessimistic complete input plus output cap; sum every later wire attempt',()=>{
    const first=boundDraftAttempt(args);
    expect(first).toEqual({ok:true,heldNanoUsd:133_056_000,outputLimit:4096});
    if(!first.ok) throw new Error('fixture');
    const unknown=settleDraftExposure('a1',first.heldNanoUsd,32_000,first.outputLimit,null);
    const second=boundDraftAttempt({...args,attemptId:'a2',commitments:[unknown]});
    expect(second).toEqual({ok:true,heldNanoUsd:116_941_000,outputLimit:2631});
    if(!second.ok) throw new Error('fixture');
    expect(boundDraftAttempt({...args,attemptId:'a3',commitments:[unknown,{attemptId:'a2',committedNanoUsd:second.heldNanoUsd}]})).toEqual({ok:false});
  });
  test('unknown count, pricing/tier or duplicate attempt refuses',()=>{
    for(const bad of [{countedInput:null},{model:'unknown'},{serviceTier:'priority'},{rateCardId:'old'},
      {wireDigest:'not-a-digest'},{commitments:[{attemptId:'a1',committedNanoUsd:1}]},
      {commitments:[{attemptId:'x',committedNanoUsd:1},{attemptId:'x',committedNanoUsd:2}]}]) {
      expect(boundDraftAttempt({...args,...bad})).toEqual({ok:false});
    }
  });
  test('valid terminal cache measurement settles, missing/invalid observation retains full hold',()=>{
    const held=133_056_000;
    expect(settleDraftExposure('a1',held,32_000,4096,{input:32000,cached:30000,output:1000})).toEqual({attemptId:'a1',committedNanoUsd:23_100_000});
    for(const usage of [null,{input:32001,cached:0,output:1},{input:32000,cached:32001,output:1},{input:32000,cached:0,output:4097}]) {
      expect(settleDraftExposure('a1',held,32000,4096,usage)).toEqual({attemptId:'a1',committedNanoUsd:held});
    }
  });
  test('nominal example net, provider ceiling, residual (not actual profit)',()=>{
    expect(draftNominalEconomics('basic')).toMatchObject({exampleNetNanoUsd:6_140_500_000,providerCeilingNanoUsd:2_500_000_000,illustrativeRemainderNanoUsd:3_640_500_000});
    expect(draftNominalEconomics('semester')).toMatchObject({exampleNetNanoUsd:8_990_500_000,providerCeilingNanoUsd:3_750_000_000,illustrativeRemainderNanoUsd:5_240_500_000});
    expect(draftNominalEconomics('degree')).toMatchObject({exampleNetNanoUsd:11_840_500_000,providerCeilingNanoUsd:5_000_000_000,illustrativeRemainderNanoUsd:6_840_500_000});
  });
});

describe('synthetic prepaid student journey, no per-action payment', () => {
  const journey: Action[] = [
    // Two intake/clarification questions.
    'course_advice','course_advice',
    // Initial plan, two comparisons, two refinements.
    'semester_plan','semester_plan','semester_plan','semester_plan','semester_plan',
    // Two final questions/checks.
    'course_advice','course_advice',
  ];
  test('one package, one known allowance; proposed Semester15 has only one unit left after this illustrative 14-unit journey',()=>{
    let available=15;
    const consumed=new Set<string>();
    const notices:string[]=[];
    for (const [i,mode] of journey.entries()) {
      const sel=select(mode,DRAFT_ACTIONS[mode].endpoint);
      const current=grant('semester',{availableCredits:available});
      const q=createDraftQuote(sel,[current],'q'+i,i);
      if(!q.ok) throw new Error(q.reason);
      notices.push(draftAllowanceNotice(available,mode).state);
      // Synchronous test-only store models atomic debit/quote claim. Actual DB
      // binding is absent, as the separate PGlite counterexample demonstrates.
      const claim=recheckDraftQuote(q.value,sel,[current],i+1,consumed.has(q.value.id));
      if(!claim.ok) throw new Error(claim.reason);
      consumed.add(q.value.id);
      available-=claim.value.credits; // held then delivered in this fixture
      expect(recheckDraftQuote(q.value,sel,[grant('semester',{availableCredits:available})],i+1,true))
        .toMatchObject({ok:false,reason:'quote_already_used'});
    }
    expect(available).toBe(1);
    expect(notices).toContain('near_limit');
    expect(draftAllowanceNotice(available,'semester_plan')).toEqual({state:'insufficient'});
    expect(draftAllowanceNotice(available,'course_advice')).toEqual({state:'near_limit',remainingAfter:0});
    // No new purchase or network operation; a richer journey exceeds15.
    const twoMoreRefinements=journey.reduce((a,m)=>a+DRAFT_ACTIONS[m].credits,0)+4;
    expect(twoMoreRefinements).toBe(18);
    expect(twoMoreRefinements).toBeGreaterThan(DRAFT_TIERS.semester.balance);
    // Degree20 can accommodate18 but one degree scenario costs4.
    expect(DRAFT_TIERS.degree.balance-twoMoreRefinements).toBe(2);
    expect(draftAllowanceNotice(2,'degree_scenario')).toEqual({state:'insufficient'});
  });
  test('failed delivery restores held allowance once but quote cannot be reused; provider exposure remains',()=>{
    const q=quoteFor('semester_plan','semester');
    let available=15,used=false,held=0,released=false;
    const sel=select('semester_plan');
    const accept=()=>recheckDraftQuote(q,sel,[grant('semester',{availableCredits:available})],101,used);
    expect(accept().ok).toBe(true);
    used=true;
    held=q.credits;available-=held;
    const release=()=>{ if (!released){released=true;available+=held;held=0;} };
    release();release();
    expect(available).toBe(15);
    expect(accept()).toMatchObject({ok:false,reason:'quote_already_used'});
    expect(settleDraftExposure('attempt',1_000_000,50,512,null)).toEqual({attemptId:'attempt',committedNanoUsd:1_000_000});
  });
});

test('illustrative generous 10/20/30 allowance reduces contribution at the old nominal prices',()=>{
  expect(draftAllowanceEconomics('basic',10).contributionPercent).toBeCloseTo(59.2867,1);
  expect(draftAllowanceEconomics('semester',20)).toMatchObject({ illustrativeRemainderNanoUsd:3_990_500_000});
  expect(draftAllowanceEconomics('semester',20).contributionPercent).toBeCloseTo(44.39,1);
  expect(draftAllowanceEconomics('degree',30)).toMatchObject({illustrativeRemainderNanoUsd:4_340_500_000});
  expect(draftAllowanceEconomics('degree',30).contributionPercent).toBeCloseTo(36.66,1);
  expect([10,20,30].map(u=>draftIllustrativeGrossFloorCents(u,55))).toEqual([638,1223,1808]);
  expect([10,20,30].map(u=>draftIllustrativeGrossFloorCents(u,60))).toEqual([711,1369,2027]);
});

test('alternative illustrative 10/20/30 at $6.99/$12.99/$18.99, not a live offer or approval',()=>{
  const options=[[10,699,3_640_500_000],[20,1299,6_840_500_000],[30,1899,10_040_500_000]] as const;
  for (const [units,price,expected] of options) {
    const e=draftIllustrativeOfferEconomics(units,price);
    expect(e.illustrativeRemainderNanoUsd).toBe(expected);
    expect(e.contributionPercent).toBeGreaterThanOrEqual(55);
    expect(e.contributionPercent).toBeLessThan(60);
  }
  // Old catalog proposal object is unchanged by the comparison.
  expect(DRAFT_TIERS.semester.balance).toBe(15);
  expect(DRAFT_TIERS.semester.nominalPriceCents).toBe(999);
});
