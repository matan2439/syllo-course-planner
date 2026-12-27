import { act,fireEvent,render,screen,waitFor } from '@testing-library/react'
import SiteTermsGate,{SITE_TERMS_REFRESH_EVENT} from './SiteTermsGate'
import { TERMS_PRESENTATION_VERSION } from '../../../shared/legal/site_terms'
let mockUser:{id:string}|null={id:'account-a'}
jest.mock('../auth/AuthProvider',()=>({useAuth:()=>({user:mockUser,loading:false})}))
const release=(id:number)=>({state:'published',releaseId:'synthetic-'+id,presentationVersion:TERMS_PRESENTATION_VERSION,
 terms:{version:'terms-'+id,sha256:'a'.repeat(64),href:'/legal/archive/terms-'+id},
 privacyNotice:{version:'notice-'+id,sha256:'b'.repeat(64),href:'/legal/archive/notice-'+id}})
const required=(id:number)=>({rollout:'on',status:{state:'required',release:release(id),challenge:'synthetic-challenge-'+id+'0'.repeat(30)}})
const accepted=(id:number)=>({state:'accepted',release:release(id),acceptedAt:'2026-01-01T00:00:00Z'})
const reply=(body:unknown,ok=true)=>({ok,json:async()=>body})
const content=<button>Paid action</button>
beforeEach(()=>{
 mockUser={id:'account-a'}
 Object.defineProperties(HTMLDialogElement.prototype,{
  showModal:{configurable:true,value:function(this:HTMLDialogElement){this.setAttribute('open','')}},
  close:{configurable:true,value:function(this:HTMLDialogElement){this.removeAttribute('open')}},
 })
})
test('off renders unchanged with zero network or prompt; enabled but guest performs no GET or POST',()=>{
 const wire=jest.fn()
 const r=render(<SiteTermsGate enabled={false} fetchImpl={wire}>{content}</SiteTermsGate>)
 expect(screen.getByRole('button',{name:'Paid action'})).toBeInTheDocument()
 expect(wire).not.toHaveBeenCalled()
 mockUser=null
 r.rerender(<SiteTermsGate enabled fetchImpl={wire}>{content}</SiteTermsGate>)
 expect(screen.queryByRole('button',{name:'Paid action'})).not.toBeInTheDocument()
 expect(wire).not.toHaveBeenCalled()
})
test('server off and an already accepted receipt both bypass modal; no assent POST',async()=>{
 const wire=jest.fn().mockResolvedValueOnce(reply({rollout:'off'})).mockResolvedValueOnce(reply({rollout:'on',status:accepted(1)}))
 render(<SiteTermsGate enabled fetchImpl={wire}>{content}</SiteTermsGate>)
 expect(await screen.findByRole('button',{name:'Paid action'})).toBeInTheDocument()
 act(()=>window.dispatchEvent(new Event('focus')))
 await waitFor(()=>expect(wire).toHaveBeenCalledTimes(2))
 expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
 expect(wire.mock.calls.every(c=>!c[1]?.method)).toBe(true)
})
test('explicit unchecked assent, current receipt after success, changed release via server refusal resets form',async()=>{
 const wire=jest.fn().mockResolvedValueOnce(reply(required(1))).mockResolvedValueOnce(reply({ok:true,status:accepted(1)}))
  .mockResolvedValueOnce(reply({rollout:'on',status:accepted(1)})).mockResolvedValueOnce(reply(required(2)))
 render(<SiteTermsGate enabled fetchImpl={wire}>{content}</SiteTermsGate>)
 const box=await screen.findByRole('checkbox')
 expect(box).not.toBeChecked()
 expect(screen.queryByRole('button',{name:'Paid action'})).not.toBeInTheDocument()
 fireEvent.click(box)
 fireEvent.click(screen.getByRole('button',{name:'אישור והמשך'}))
 await waitFor(()=>expect(wire).toHaveBeenCalledTimes(3))
 expect(JSON.parse(wire.mock.calls[1][1].body)).toMatchObject({agreed:true,releaseId:'synthetic-1'})
 expect(await screen.findByRole('button',{name:'Paid action'})).toBeInTheDocument()
 act(()=>window.dispatchEvent(new Event(SITE_TERMS_REFRESH_EVENT)))
 expect(await screen.findByRole('checkbox')).not.toBeChecked()
 expect(screen.queryByRole('button',{name:'Paid action'})).not.toBeInTheDocument()
})
test('decline keeps purchase/AI control blocked; network failure cannot unlock',async()=>{
 const wire=jest.fn().mockResolvedValueOnce(reply(required(1))).mockRejectedValueOnce(new Error('offline'))
 render(<SiteTermsGate enabled fetchImpl={wire}>{content}</SiteTermsGate>)
 await screen.findByRole('checkbox')
 fireEvent.click(screen.getByRole('button',{name:'לא כעת'}))
 expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
 expect(screen.queryByRole('button',{name:'Paid action'})).not.toBeInTheDocument()
 expect(wire).toHaveBeenCalledTimes(1)
 fireEvent.click(screen.getByRole('button',{name:'בדיקה מחדש'}))
 await waitFor(()=>expect(screen.getByRole('status')).toHaveTextContent('לא ניתן'))
 expect(screen.queryByRole('button',{name:'Paid action'})).not.toBeInTheDocument()
})
test('account switch discards old required form and in-flight acceptance',async()=>{
 let resolve!: (v:unknown)=>void
 const wire=jest.fn().mockResolvedValueOnce(reply(required(1))).mockImplementationOnce(()=>new Promise(r=>{resolve=r}))
  .mockResolvedValueOnce(reply(required(2)))
 const r=render(<SiteTermsGate enabled fetchImpl={wire}>{content}</SiteTermsGate>)
 fireEvent.click(await screen.findByRole('checkbox'))
 fireEvent.click(screen.getByRole('button',{name:'אישור והמשך'}))
 mockUser={id:'account-b'}
 r.rerender(<SiteTermsGate enabled fetchImpl={wire}>{content}</SiteTermsGate>)
 await waitFor(()=>expect(screen.getByRole('checkbox')).not.toBeChecked())
 await act(async()=>resolve(reply({ok:true,status:accepted(1)})))
 expect(screen.queryByRole('button',{name:'Paid action'})).not.toBeInTheDocument()
 expect(screen.getByRole('checkbox')).not.toBeChecked()
})
