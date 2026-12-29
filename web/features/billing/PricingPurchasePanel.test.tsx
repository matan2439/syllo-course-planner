import { fireEvent, render, screen, within } from '@testing-library/react'
import PricingPurchasePanel from './PricingPurchasePanel'
import { useAuth } from '../auth/AuthProvider'
import { LocaleProvider, useLocale } from '../locale/LocaleProvider'
import { BUY_CREDITS_EVENT, OPEN_ACCOUNT_EVENT } from './ai_access'

jest.mock('../auth/AuthProvider', () => ({ useAuth: jest.fn() }))

const auth = (overrides: Record<string,unknown> = {}) =>
  (useAuth as jest.Mock).mockReturnValue({ enabled: true, loading:false, user:null, profile:null, ...overrides })
const mockPackages = (body: unknown, ok = true) => {
  global.fetch = jest.fn(async () => ({ ok, json:async()=>body })) as never
}
const live = {ok:true,environment:'production',packages:[
  {id:'credits_small',credits:10,paddle_price_id:'pri_small'},
  {id:'credits_medium',credits:15,paddle_price_id:'pri_medium'},
  {id:'credits_large',credits:20,paddle_price_id:'pri_large'},
]}
const listener = (event:string) => {
  const cb=jest.fn()
  window.addEventListener(event,cb)
  return { cb, cleanup:()=>window.removeEventListener(event,cb) }
}
beforeEach(()=>{
  process.env.NEXT_PUBLIC_PADDLE_CLIENT_TOKEN='live_test'
  auth()
})
test('no launch even with a live client token when the server reports no packages',async()=>{
  mockPackages({...live,packages:[]})
  render(<PricingPurchasePanel />)
  await screen.findByText('הרכישה עדיין אינה זמינה.')
  expect(screen.queryByRole('button',{name:/לרכוש|רכישת קרדיטים/})).not.toBeInTheDocument()
  expect(screen.getAllByText('לא זמין לרכישה כרגע')).toHaveLength(3)
  expect(screen.getByText('$6.99')).toBeInTheDocument()
})
test('same open server status sends a guest through the existing sign-in flow, not checkout',async()=>{
  mockPackages(live)
  const account=listener(OPEN_ACCOUNT_EVENT), buy=listener(BUY_CREDITS_EVENT)
  try {
    render(<PricingPurchasePanel/>)
    fireEvent.click(await screen.findByRole('button',{name:'התחברו כדי לרכוש'}))
    expect(account.cb).toHaveBeenCalledTimes(1)
    expect(buy.cb).not.toHaveBeenCalled()
    expect(global.fetch).toHaveBeenCalledTimes(1)
  } finally {account.cleanup();buy.cleanup()}
})
test('a signed in customer enters the existing purchase dialog, while the server stays authoritative',async()=>{
  auth({user:{id:'u'}})
  mockPackages(live)
  const buy=listener(BUY_CREDITS_EVENT)
  try {
    render(<PricingPurchasePanel/>)
    fireEvent.click(await screen.findByRole('button',{name:'רכישת קרדיטים'}))
    expect(buy.cb).toHaveBeenCalledTimes(1)
    expect(global.fetch).toHaveBeenCalledWith('/api/billing/packages',expect.objectContaining({cache:'no-store'}))
  }finally{buy.cleanup()}
})
test('sandbox catalog is never advertised as live production packages, unknown live binding fails closed',async()=>{
  mockPackages({...live,environment:'sandbox'})
  const first=render(<PricingPurchasePanel/>)
  await screen.findByText('הרכישה עדיין אינה זמינה.')
  first.unmount()
  mockPackages({...live,packages:[{id:'credits_small',credits:50,paddle_price_id:'pri_small'}]})
  render(<PricingPurchasePanel />)
  await screen.findByText(/לא הצלחנו לבדוק/)
  expect(screen.queryByRole('button',{name:'התחברו כדי לרכוש'})).toBeNull()
})
test('a billing-exempt developer is not offered an inoperative purchase button',async()=>{
  auth({user:{id:'u'},profile:{billing_exempt:true}})
  mockPackages(live)
  render(<PricingPurchasePanel/>)
  await screen.findByText('חשבון הפיתוח שלכם פטור מרכישת קרדיטים.')
  expect(screen.queryByRole('button',{name:'רכישת קרדיטים'})).toBeNull()
})

test('payment links require explicit resume for signed-in owner, and do not create a new checkout',async()=>{
  auth({user:{id:'u'}})
  mockPackages(live)
  const id='txn_01h2b0qpjc0xt8k5aw6nsdec4p'
  window.history.replaceState(null,'','/pricing?_ptxn='+id)
  const resume=listener('syllo:resume-credits'),buy=listener(BUY_CREDITS_EVENT)
  try {
    render(<PricingPurchasePanel/>)
    const button=await screen.findByRole('button',{name:'המשך רכישה קיימת'})
    expect(resume.cb).not.toHaveBeenCalled()
    expect(screen.queryByRole('button',{name:'רכישת קרדיטים'})).toBeNull()
    fireEvent.click(button)
    expect(resume.cb.mock.calls[0][0].detail).toBe(id)
    expect(buy.cb).not.toHaveBeenCalled()
  }finally{resume.cleanup();buy.cleanup();window.history.replaceState(null,'','/')}
})


test('packages differ only in response balance, with transparent base unit costs and practical fit',async()=>{
  mockPackages({...live,packages:[]})
  render(<PricingPurchasePanel/>)
  await screen.findByText('הרכישה עדיין אינה זמינה.')
  expect(screen.getByText(/אותו עוזר AI בכל החבילות/)).toBeVisible()
  const cards=screen.getAllByRole('article')
  expect(cards).toHaveLength(3)
  for (const [i,price,count,unit] of [[0,'$6.99','10 תשובות AI','$0.70'],[1,'$9.99','15 תשובות AI','$0.67'],[2,'$12.99','20 תשובות AI','$0.65']] as const) {
    const card=within(cards[i])
    expect(card.getByText(price)).toBeVisible()
    expect(card.getByText(count)).toBeVisible()
    expect(card.getByText(unit)).toBeVisible()
    expect(card.getByText('לא זמין לרכישה כרגע')).toBeVisible()
  }
  expect(screen.getByText(/אינן מבטיחות תוצאה/)).toBeVisible()
})

function SwitchLocale() {
  const {setLocale}=useLocale()
  return <button onClick={()=>setLocale('en')}>Switch language</button>
}
test('English package details and status fully switch together, without changing entitlements',async()=>{
  mockPackages({...live,packages:[]})
  try {
    render(<LocaleProvider><SwitchLocale/><PricingPurchasePanel/></LocaleProvider>)
    await screen.findByText('הרכישה עדיין אינה זמינה.')
    fireEvent.click(screen.getByRole('button',{name:'Switch language'}))
    await screen.findByText('Purchases are not available yet.')
    expect(document.documentElement.dir).toBe('ltr')
    expect(screen.getByText('Same AI assistant in every package; only the response balance differs.')).toBeVisible()
    expect(screen.getAllByText('Not available yet')).toHaveLength(3)
    expect(screen.getByText('10 AI responses')).toBeVisible()
    expect(screen.getByText('15 AI responses')).toBeVisible()
    expect(screen.getByText('20 AI responses')).toBeVisible()
    expect(screen.queryByText('תכנון ממוקד')).toBeNull()
    expect(screen.getByText(/Examples illustrate possible uses/)).toBeVisible()
  }finally{localStorage.clear();document.documentElement.dir='rtl';document.documentElement.lang='he'}
})
