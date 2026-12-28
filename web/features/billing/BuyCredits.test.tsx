import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import BuyCredits from './BuyCredits'
import PricingPurchasePanel from './PricingPurchasePanel'
import { TERMS_PRESENTATION_VERSION } from '../../../shared/legal/site_terms'
jest.mock('../auth/AuthProvider',()=>({useAuth:()=>({user:{id:'fixture-account'},loading:false,enabled:true,profile:null})}))
import * as paddleClient from './paddle-client'

jest.mock('../../../shared/billing/legal_versions', () => ({
  ...jest.requireActual('../../../shared/billing/legal_versions'),
  IMMEDIATE_SERVICE_CONSENT_VERSION: null,
}))
const setImmediateVersion = (value: string | null) => {
  jest.requireMock('../../../shared/billing/legal_versions').IMMEDIATE_SERVICE_CONSENT_VERSION = value
}

afterEach(() => jest.restoreAllMocks())

const PKG = { id: 'credits_small', name_he: 'חבילה קטנה', credits: 50, paddle_price_id: 'pri_small' }

function installPaddle() {
  let callback: (e: unknown) => void = () => {}
  const paddle = {
    Environment: { set: jest.fn() },
    Initialize: jest.fn((o: { eventCallback: (e: unknown) => void }) => { callback = o.eventCallback }),
    Checkout: { open: jest.fn() },
    PricePreview: jest.fn(async () => ({ data: { details: { lineItems: [{ price: { id: 'pri_small' }, product: { name: 'Syllo Credits Small' }, formattedTotals: { total: '$5.00' } }] } } })),
  }
  window.Paddle = paddle as never
  return { paddle, emit: (e: unknown) => callback(e) }
}

function mockApi(statuses: Array<Record<string, unknown>>) {
  const calls: Array<{ url: string; body?: unknown }> = []
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    const json = url.startsWith('/api/billing/packages') ? { ok: true, packages: [PKG] }
      : url.startsWith('/api/billing/me') ? { ok: true, purchases: [{ payment_id: '1', status: 'completed', completed_at: null, credits: { purchased: 50, consumed: 12, in_use: 0, unused: 38, revoked: 0 } }] }
      : url.startsWith('/api/billing/checkout') ? { ok: true, transaction_id: 'txn_1', payment_id: '9' }
      : statuses.shift() ?? { ok: true, credited: false }
    return { ok: true, json: async () => json } as Response
  }) as never
  return calls
}

beforeEach(() => {
  setImmediateVersion(null)
  process.env.NEXT_PUBLIC_PADDLE_CLIENT_TOKEN = 'test_token'
  jest.useRealTimers()
})

test('no checkout configured: the trigger explains instead of being a dead button', () => {
  delete process.env.NEXT_PUBLIC_PADDLE_CLIENT_TOKEN
  global.fetch = jest.fn() as never
  render(<BuyCredits onBalanceChanged={() => {}} />)
  const button = screen.getByRole('button', { name: 'רכישת קרדיטים תיפתח בקרוב' })
  expect(button).toBeDisabled()
  fireEvent.click(button)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(global.fetch).not.toHaveBeenCalled()
  // The dialog host (trigger={false}) still renders nothing on its own.
  const { container } = render(<BuyCredits onBalanceChanged={() => {}} trigger={false} />)
  expect(container).toBeEmptyDOMElement()
})

test('purchase flow: disclosure required, server-created checkout, balance only after server confirmation', async () => {
  const { paddle, emit } = installPaddle()
  const calls = mockApi([{ ok: true, credited: false }, { ok: true, credited: true, credits: 50 }])
  const onBalanceChanged = jest.fn()
  render(<BuyCredits onBalanceChanged={onBalanceChanged} />)
  fireEvent.click(screen.getByRole('button', { name: 'קניית קרדיטים' }))

  const buy = await screen.findByRole('button', { name: /50 AI credits/ })
  // Name and localized price both come from Paddle, not from Syllo code.
  await waitFor(() => expect(buy).toHaveTextContent('Syllo Credits Small'))
  expect(buy).toHaveTextContent('$5.00')
  expect(screen.getByTestId('purchase-disclosure')).toBeInTheDocument()
  expect(screen.getByTestId('purchase-history')).toHaveTextContent('50 נרכשו · 12 נוצלו · 38 זמינים')
  expect(buy).toBeDisabled() // disclosure not accepted yet
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(buy)

  await waitFor(() => expect(paddle.Checkout.open).toHaveBeenCalledWith({ transactionId: 'txn_1' }))
  // The browser sends a package id and the disclosure version — never credits, prices or a user id.
  expect(calls.find((c) => c.url === '/api/billing/checkout')!.body).toEqual({
    package_id: 'credits_small', disclosure_version: expect.stringContaining('purchase-disclosure'), accepted: true,
  })

  jest.useFakeTimers()
  act(() => emit({ name: 'checkout.completed', data: { transaction_id: 'txn_1' } }))
  expect(screen.getByTestId('purchase-progress')).toHaveTextContent('אימות מאובטח של התשלום')
  expect(onBalanceChanged).not.toHaveBeenCalled() // no optimistic balance
  await act(async () => { jest.advanceTimersByTime(2_000) })
  expect(onBalanceChanged).not.toHaveBeenCalled()
  await act(async () => { jest.advanceTimersByTime(2_000) })
  await act(async () => {})
  expect(onBalanceChanged).toHaveBeenCalledTimes(1)
  expect(screen.getByTestId('purchase-success')).toHaveTextContent('+50 קרדיטים')
})

test('refund request per purchase: sends payment id + reason only, then shows the case status', async () => {
  installPaddle()
  const calls = mockApi([])
  const fetchMock = global.fetch as jest.Mock
  const base = fetchMock.getMockImplementation()!
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === '/api/billing/refund-request') {
      calls.push({ url, body: JSON.parse(String(init!.body)) })
      return { ok: true, json: async () => ({ ok: true, case_id: '7', case_status: 'open' }) } as Response
    }
    return base(url, init)
  })
  render(<BuyCredits onBalanceChanged={() => {}} />)
  fireEvent.click(screen.getByRole('button', { name: 'קניית קרדיטים' }))
  await screen.findByTestId('purchase-history')
  expect(screen.getByRole('link', { name: 'מדיניות החזרים' })).toHaveAttribute('href', '/refund-policy')

  fireEvent.click(screen.getByRole('button', { name: 'בקשת החזר' }))
  const send = screen.getByRole('button', { name: 'שליחת בקשה' })
  expect(send).toBeDisabled() // a reason is required
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '  לא השתמשתי  ' } })
  fireEvent.click(send)

  await screen.findByText('בקשת החזר התקבלה')
  expect(screen.getByText(/הבקשה נשלחה/)).toBeInTheDocument()
  // Nothing about amounts, credits or users — the server decides what the case contains.
  expect(calls.find((c) => c.url === '/api/billing/refund-request')!.body).toEqual({ payment_id: '1', reason: 'לא השתמשתי' })
  expect(screen.queryByRole('button', { name: 'בקשת החזר' })).not.toBeInTheDocument() // one open request per purchase
})

test('no refund button for a purchase that is already refunded', async () => {
  installPaddle()
  mockApi([])
  const fetchMock = global.fetch as jest.Mock
  const base = fetchMock.getMockImplementation()!
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => url.startsWith('/api/billing/me')
    ? ({ ok: true, json: async () => ({ ok: true, purchases: [{ payment_id: '1', status: 'refunded', completed_at: null, refund_request: null,
      credits: { purchased: 50, consumed: 0, in_use: 0, unused: 0, revoked: 50 } }] }) } as Response)
    : base(url, init))
  render(<BuyCredits onBalanceChanged={() => {}} />)
  fireEvent.click(screen.getByRole('button', { name: 'קניית קרדיטים' }))
  expect(await screen.findByTestId('purchase-history')).toHaveTextContent('הוחזרה')
  expect(screen.queryByRole('button', { name: 'בקשת החזר' })).not.toBeInTheDocument()
})

test('a case awaiting the customer keeps a way to answer', async () => {
  installPaddle()
  mockApi([])
  const fetchMock = global.fetch as jest.Mock
  const base = fetchMock.getMockImplementation()!
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => url.startsWith('/api/billing/me')
    ? ({ ok: true, json: async () => ({ ok: true, purchases: [{ payment_id: '1', status: 'completed', completed_at: null,
      refund_request: { case_status: 'awaiting_customer', requested_at: '2026-10-01T00:00:00Z' },
      credits: { purchased: 50, consumed: 0, in_use: 0, unused: 50, revoked: 0 } }] }) } as Response)
    : base(url, init))
  render(<BuyCredits onBalanceChanged={() => {}} />)
  fireEvent.click(screen.getByRole('button', { name: 'קניית קרדיטים' }))
  expect(await screen.findByText('בקשת החזר ממתינה לתשובתך')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'הוספת פרטים לבקשה' }))
  expect(screen.getByRole('textbox')).toBeInTheDocument()
})


test('buy is blocked until a current localized quote is visible and agreement resets on each dialog', async () => {
  const { paddle } = installPaddle()
  let releaseQuote: ((data: any) => void) | undefined
  paddle.PricePreview.mockImplementationOnce(() => new Promise(resolve => { releaseQuote = resolve }))
  jest.spyOn(paddleClient, 'loadPaddle').mockResolvedValue(paddle as any)
  const calls = mockApi([])
  render(<BuyCredits onBalanceChanged={() => {}} />)
  fireEvent.click(screen.getByRole('button', {name:'קניית קרדיטים'}))
  const buy = await screen.findByRole('button',{name:/50 AI credits/})
  fireEvent.click(screen.getByRole('checkbox'))
  expect(buy).toBeDisabled()
  fireEvent.click(buy)
  expect(calls.filter(c=>c.url==='/api/billing/checkout')).toHaveLength(0)
  await act(async()=>releaseQuote!({data:{details:{lineItems:[{price:{id:'pri_small'},product:{name:'Syllo'},formattedTotals:{total:'₪20.00'}}]}}}))
  expect(buy).toHaveTextContent('₪20.00')
  expect(buy).toBeEnabled()
  expect(screen.getByRole('link',{name:'תנאי השימוש'})).toHaveAttribute('href','/terms')
  expect(screen.getByRole('link',{name:'מדיניות הפרטיות'})).toHaveAttribute('href','/privacy')
  fireEvent.click(screen.getByRole('button',{name:'סגירה'}))
  fireEvent.click(screen.getByRole('button',{name:'קניית קרדיטים'}))
  await screen.findByRole('button',{name:/50 AI credits/})
  expect(screen.getByRole('checkbox')).not.toBeChecked()
  expect(screen.getByRole('button',{name:/50 AI credits/})).toBeDisabled()
})

test('a failed or missing matching price quote never allows the package to be bought', async () => {
  const { paddle }=installPaddle()
  paddle.PricePreview.mockResolvedValueOnce({data:{details:{lineItems:[]}}})
  jest.spyOn(paddleClient,'loadPaddle').mockResolvedValue(paddle as any)
  const calls=mockApi([])
  render(<BuyCredits onBalanceChanged={()=>{}}/>)
  fireEvent.click(screen.getByRole('button',{name:'קניית קרדיטים'}))
  await screen.findByText(/לא ניתן היה לקבל מחיר עדכני/)
  fireEvent.click(screen.getByRole('checkbox'))
  const buy=screen.getByRole('button',{name:/50 AI credits/})
  expect(buy).toBeDisabled()
  fireEvent.click(buy)
  expect(calls.filter(c=>c.url==='/api/billing/checkout')).toHaveLength(0)
})

test('approved versioned immediate-service consent remains a separate unchecked requirement',async()=>{
  setImmediateVersion('immediate-service-approved-test')
  const { paddle }=installPaddle()
  jest.spyOn(paddleClient,'loadPaddle').mockResolvedValue(paddle as any)
  const calls=mockApi([])
  render(<BuyCredits onBalanceChanged={()=>{}}/>)
  fireEvent.click(screen.getByRole('button',{name:'קניית קרדיטים'}))
  const buy=await screen.findByRole('button',{name:/50 AI credits/})
  await waitFor(()=>expect(buy).toHaveTextContent('$5.00'))
  const boxes=screen.getAllByRole('checkbox')
  expect(boxes).toHaveLength(2)
  expect(boxes[1]).not.toBeChecked()
  fireEvent.click(boxes[0])
  expect(buy).toBeDisabled()
  fireEvent.click(boxes[1])
  expect(buy).toBeEnabled()
  fireEvent.click(buy)
  await waitFor(()=>expect(calls.find(c=>c.url==='/api/billing/checkout')?.body).toMatchObject({accepted:true,immediate_service_consent:true}))
})

test('a closed sales gate has no buy button, but the purchase history remains available',async()=>{
  const { paddle }=installPaddle()
  jest.spyOn(paddleClient,'loadPaddle').mockResolvedValue(paddle as any)
  const calls=mockApi([])
  const fetchMock=global.fetch as jest.Mock
  const base=fetchMock.getMockImplementation()!
  fetchMock.mockImplementation(async (url:string,init?:RequestInit)=>url.startsWith('/api/billing/packages')
    ? {ok:true,json:async()=>({ok:true,environment:'production',packages:[]})} as Response
    : base(url,init))
  render(<BuyCredits onBalanceChanged={()=>{}}/>)
  fireEvent.click(screen.getByRole('button',{name:'קניית קרדיטים'}))
  await screen.findByText('רכישת קרדיטים אינה זמינה כרגע.')
  expect(screen.getByTestId('purchase-history')).toBeInTheDocument()
  expect(screen.queryByRole('button',{name:/AI credits/})).not.toBeInTheDocument()
  expect(paddle.PricePreview).not.toHaveBeenCalled()
  expect(calls.filter(c=>c.url==='/api/billing/checkout')).toHaveLength(0)
})

test('a late quote from a dismissed dialog cannot enable the next dialog', async()=>{
  const {paddle}=installPaddle()
  let oldQuote: ((v:any)=>void)|undefined
  let newQuote: ((v:any)=>void)|undefined
  paddle.PricePreview.mockImplementationOnce(()=>new Promise(resolve=>{oldQuote=resolve}))
    .mockImplementationOnce(()=>new Promise(resolve=>{newQuote=resolve}))
  jest.spyOn(paddleClient,'loadPaddle').mockResolvedValue(paddle as any)
  const calls=mockApi([])
  render(<BuyCredits onBalanceChanged={()=>{}}/>)
  fireEvent.click(screen.getByRole('button',{name:'קניית קרדיטים'}))
  await waitFor(()=>expect(oldQuote).toBeDefined())
  fireEvent.click(screen.getByRole('button',{name:'סגירה'}))
  fireEvent.click(screen.getByRole('button',{name:'קניית קרדיטים'}))
  const buy=await screen.findByRole('button',{name:/50 AI credits/})
  await waitFor(()=>expect(newQuote).toBeDefined())
  fireEvent.click(screen.getByRole('checkbox'))
  const quote=(total:string)=>({data:{details:{lineItems:[{price:{id:'pri_small'},product:{name:'Syllo'},formattedTotals:{total}}]}}})
  await act(async()=>oldQuote!(quote('$1.00')))
  expect(buy).not.toHaveTextContent('$1.00')
  expect(buy).toBeDisabled()
  fireEvent.click(buy)
  expect(calls.filter(c=>c.url==='/api/billing/checkout')).toHaveLength(0)
  await act(async()=>newQuote!(quote('$6.99')))
  expect(buy).toHaveTextContent('$6.99')
  expect(buy).toBeEnabled()
})

test('closing before the server transaction resolves cannot open a stale checkout',async()=>{
  const {paddle}=installPaddle()
  jest.spyOn(paddleClient,'loadPaddle').mockResolvedValue(paddle as any)
  mockApi([])
  let complete: ((r:Response)=>void)|undefined
  const f=global.fetch as jest.Mock, base=f.getMockImplementation()!
  f.mockImplementation((url:string,init?:RequestInit)=>url==='/api/billing/checkout'
    ? new Promise(resolve=>{complete=resolve})
    : base(url,init))
  render(<BuyCredits onBalanceChanged={()=>{}}/>)
  fireEvent.click(screen.getByRole('button',{name:'קניית קרדיטים'}))
  const buy=await screen.findByRole('button',{name:/50 AI credits/})
  await waitFor(()=>expect(buy).toHaveTextContent('$5.00'))
  fireEvent.click(screen.getByRole('checkbox'))
  fireEvent.click(buy)
  expect(complete).toBeDefined()
  fireEvent.click(screen.getByRole('button',{name:'סגירה'}))
  await act(async()=>complete!({ok:true,json:async()=>({ok:true,transaction_id:'txn_late'})} as Response))
  expect(paddle.Checkout.open).not.toHaveBeenCalled()
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('an unverified _ptxn URL cannot trigger Paddle automatic initialization or a new purchase', async()=>{
  const {paddle}=installPaddle()
  window.history.replaceState(null,'','/pricing?_ptxn=txn_01h2b0qpjc0xt8k5aw6nsdec4p')
  const calls=mockApi([])
  try {
    await expect(paddleClient.loadPaddle(()=>{})).rejects.toThrow('Unverified checkout link')
    render(<BuyCredits onBalanceChanged={()=>{}}/>)
    fireEvent.click(screen.getByRole('button',{name:'קניית קרדיטים'}))
    await screen.findByText(/פתחו את הרכישה הקיימת/)
    expect(paddle.Initialize).not.toHaveBeenCalled()
    expect(paddle.Checkout.open).not.toHaveBeenCalled()
    expect(calls).toHaveLength(0)
  }finally{window.history.replaceState(null,'','/')}
})

test('owned payment link loads only its package, rechecks consent and resumes without creating a new transaction',async()=>{
  const {paddle}=installPaddle()
  const id='txn_01h2b0qpjc0xt8k5aw6nsdec4p'
  jest.spyOn(paddleClient,'loadPaddle').mockImplementation(async()=>{expect(new URL(window.location.href).searchParams.has('_ptxn')).toBe(false);return paddle as any})
  window.history.replaceState(null,'','/pricing?_ptxn='+id+'&keep=1')
  const calls:Array<{url:string,method?:string}>=[]
  global.fetch=jest.fn(async(url:string,init?:RequestInit)=>{
    calls.push({url,method:init?.method})
    const json=url.includes('/resume?')?{ok:true,package:PKG}:url==='/api/billing/resume'?{ok:true,transaction_id:id}:{ok:true,purchases:[]}
    return {ok:true,json:async()=>json} as Response
  }) as never
  try{
    render(<BuyCredits onBalanceChanged={()=>{}}/>)
    act(()=>window.dispatchEvent(new CustomEvent('syllo:resume-credits',{detail:id})))
    const offer=await screen.findByRole('button',{name:/Syllo Credits Small/})
    expect(offer).toBeDisabled()
    expect(window.location.search).toBe('?keep=1')
    expect(paddle.Checkout.open).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(offer)
    await waitFor(()=>expect(paddle.Checkout.open).toHaveBeenCalledWith({transactionId:id}))
    expect(calls.filter(c=>c.method==='POST')).toEqual([{url:'/api/billing/resume',method:'POST'}])
    expect(calls.some(c=>c.url.includes('/checkout'))).toBe(false)
  }finally{window.history.replaceState(null,'','/')}
})

test('sign-out unmount while ownership lookup is pending cannot initialize or open Paddle',async()=>{
 const {paddle}=installPaddle()
 jest.spyOn(paddleClient,'loadPaddle').mockResolvedValue(paddle as any)
 const id='txn_01h2b0qpjc0xt8k5aw6nsdec4p'
 let complete:((r:Response)=>void)|undefined
 global.fetch=jest.fn(async(url:string)=>url.includes('/resume?')?new Promise<Response>(resolve=>{complete=resolve}):{ok:true,json:async()=>({ok:true,purchases:[]})} as Response) as never
 const component=render(<BuyCredits onBalanceChanged={()=>{}}/>)
 act(()=>window.dispatchEvent(new CustomEvent('syllo:resume-credits',{detail:id})))
 await waitFor(()=>expect(complete).toBeDefined())
 component.unmount()
 await act(async()=>complete!({ok:true,json:async()=>({ok:true,package:PKG})} as Response))
 expect(paddleClient.loadPaddle).not.toHaveBeenCalled()
 expect(paddle.Checkout.open).not.toHaveBeenCalled()
})


test('pricing resume entry shares the site receipt gate; 428 reopens only the owned checkout with fresh quote and unchecked consent',async()=>{
  process.env.NEXT_PUBLIC_SITE_TERMS_ROLLOUT='enabled'
  Object.defineProperties(HTMLDialogElement.prototype,{
    showModal:{configurable:true,value:function(this:HTMLDialogElement){this.setAttribute('open','')}},
    close:{configurable:true,value:function(this:HTMLDialogElement){this.removeAttribute('open')}},
  })
  const {paddle}=installPaddle()
  jest.spyOn(paddleClient,'loadPaddle').mockResolvedValue(paddle as any)
  const id='txn_01h2b0qpjc0xt8k5aw6nsdec4p'
  window.history.replaceState(null,'','/pricing?_ptxn='+id)
  let accepted=false,releaseId=1,resumePosts=0
  const release=()=>({state:'published',releaseId:'synthetic-'+releaseId,presentationVersion:TERMS_PRESENTATION_VERSION,
    terms:{version:'terms-'+releaseId,sha256:'a'.repeat(64),href:'/legal/archive/terms-'+releaseId},
    privacyNotice:{version:'notice-'+releaseId,sha256:'b'.repeat(64),href:'/legal/archive/notice-'+releaseId}})
  const status=()=>accepted?{state:'accepted',release:release(),acceptedAt:'2026-12-28T00:00:00Z'}:
    {state:'required',release:release(),challenge:'synthetic-challenge-'+releaseId+'0'.repeat(30)}
  const calls:Array<{url:string,method?:string,body?:any}>=[]
  global.fetch=jest.fn(async(url:string,init?:RequestInit)=>{
    calls.push({url,method:init?.method,body:init?.body&&JSON.parse(String(init.body))})
    let body:any,code=200
    if(url==='/api/legal/site-terms'){
      if(init?.method==='POST'){accepted=true;body={ok:true,status:status()}}
      else body={rollout:'on',status:status()}
    }else if(url==='/api/billing/packages')body={ok:true,environment:'production',packages:[{...PKG,credits:10}]}
    else if(url.includes('/resume?'))body={ok:true,package:PKG}
    else if(url==='/api/billing/me')body={ok:true,purchases:[{payment_id:'1',status:'completed',credits:{purchased:50,consumed:12,unused:38,in_use:0,revoked:0}}]}
    else if(url==='/api/billing/resume'){
      if(++resumePosts===1){accepted=false;releaseId=2;code=428;body={ok:false,code:'SITE_TERMS_REQUIRED'}}
      else body={ok:true,transaction_id:id}
    }else throw Error('unexpected '+url)
    return {ok:code===200,status:code,json:async()=>body} as Response
  }) as never
  try{
    render(<><PricingPurchasePanel/><BuyCredits onBalanceChanged={()=>{}} trigger={false}/></>)
    fireEvent.click(await screen.findByRole('button',{name:'המשך רכישה קיימת'}))
    const consent=await screen.findByRole('checkbox')
    expect(consent).not.toBeChecked()
    expect(screen.queryByRole('button',{name:/50 AI credits/})).toBeNull()
    expect(screen.getByRole('button',{name:'בקשת החזר'})).toBeInTheDocument()
    fireEvent.click(consent);fireEvent.click(screen.getByRole('button',{name:'אישור והמשך'}))
    const first=await screen.findByRole('button',{name:/50 AI credits/})
    await waitFor(()=>expect(first).toHaveTextContent('$5.00'))
    fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(first)
    await screen.findByRole('button',{name:'אישור והמשך'})
    const next=screen.getByRole('checkbox')
    expect(next).not.toBeChecked()
    expect(paddle.Checkout.open).not.toHaveBeenCalled()
    fireEvent.click(next);fireEvent.click(screen.getByRole('button',{name:'אישור והמשך'}))
    const final=await screen.findByRole('button',{name:/50 AI credits/})
    await waitFor(()=>expect(final).toHaveTextContent('$5.00'))
    expect(final).toBeDisabled()
    expect(screen.getByRole('checkbox')).not.toBeChecked()
    expect(paddle.PricePreview).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(final)
    await waitFor(()=>expect(paddle.Checkout.open).toHaveBeenCalledWith({transactionId:id}))
    expect(calls.filter(c=>c.url==='/api/billing/resume'&&c.method==='POST')).toHaveLength(2)
    expect(calls.some(c=>c.url==='/api/billing/checkout')).toBe(false)
  }finally{delete process.env.NEXT_PUBLIC_SITE_TERMS_ROLLOUT;window.history.replaceState(null,'','/')}
})
