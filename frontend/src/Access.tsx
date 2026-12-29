import {useEffect,useState} from 'react'
import {Link,useNavigate,useLocation} from 'react-router-dom'
import Workspace from './Workspace'
import {logo} from './main'
import {jsonRequest} from './api'
import './access.css'
import {ArrowRight, Check, Eye, EyeOff, HeartPulse, Plane, ShieldCheck} from 'lucide-react'

export type Account={role:'admin'|'client';name:string;email:string;phone:string;country:string;city:string}
export function SignOut(){
 const [busy,B]=useState(false),[error,E]=useState('')
 return <><button type="button" disabled={busy} onClick={async()=>{
 B(true);E('')
 try{await jsonRequest('/api/v1/logout',{method:'POST'});location.replace('/login')}
 catch{E('Could not sign out. Please try again.');B(false)}
 }}>{busy?'Signing out…':'Sign out'}</button>{error&&<small role="alert">{error}</small>}</>
}
type Ticket={id:string;created_at:string;summary:{contact:Account;hospital:string;doctor:string;appointment:string;departure:string;hotel:string;provisional_return:string;total:string;pending:string[];reports:{summary:{patient_friendly_summary?:string}}[]}}
function Inbox(){
const [rows,set]=useState<Ticket[]>(),[error,E]=useState('')
function refresh(){E('');jsonRequest<Ticket[]>('/api/v1/admin/requests').then(set).catch(e=>E(e.message))}
useEffect(()=>{refresh();const timer=setInterval(refresh,60000);return()=>clearInterval(timer)},[])
return <main className="inbox">{logo}<h2>Journey requests</h2><button onClick={refresh}>Refresh</button><SignOut/><p role="status">{error||(!rows?'Loading…':rows.length?'Simulated requests · Confidential':'No requests yet')}</p>
{rows?.map(({id,created_at,summary:s})=><details className="card" key={id}><summary>{s.contact.name} · {s.hospital} · {new Date(created_at).toLocaleString()}</summary>
<p>{s.contact.email} · {s.contact.phone}<br/>{s.contact.city}, {s.contact.country}</p>
<p>{s.doctor} · {s.appointment}<br/>{s.departure} – {s.provisional_return} · {s.hotel}<br/>Estimated ₹{s.total} plus unknown charges</p>
Pending visa items · {s.pending.join(', ')||'None'}
{s.reports.map((r,i)=><p key={i}>{r.summary.patient_friendly_summary}</p>)}</details>)}</main>
}
export default function Access({signup=false}:{signup?:boolean}){
const navigate=useNavigate()
const location=useLocation()
const [user,U]=useState<Account|null>(),[busy,B]=useState(false),[message,M]=useState('')
const [created,setCreated]=useState(false)
const [visible,setVisible]=useState(false)
const [cooldown,setCooldown]=useState(0)
useEffect(()=>{
  if (!cooldown) return
  const timer=setTimeout(()=>setCooldown(n=>Math.max(0,n-1)),1000)
  return ()=>clearTimeout(timer)
},[cooldown])
useEffect(()=>{jsonRequest<Account|null>('/api/v1/me').then(U).catch(()=>U(null))},[])
useEffect(()=>{setVisible(false);M(location.state?.created?'Account created. Please sign in to continue.':'')},[signup,location.state])
if(user===undefined)return <div className="access">{logo}</div>
if(user)return user.role==='admin'?<Inbox/>:<Workspace account={user}/>
if(created)return <div className="access success-screen" role="status" aria-live="polite">
  <div className="success-card"><div className="success-check"><Check size={34}/></div>
  <h2>Welcome to Ariva</h2><p>Your account is ready. Opening your workspace…</p></div>
</div>
return <div className={signup?'access registration':'access registration signin'}>
<aside className="auth-welcome">
  {logo}
  <h1>Care abroad,<br/>closer to home.</h1>
  <p>Find a specialist, compare costs and plan your trip in one place.</p>
  <div className="auth-welcome-art" aria-hidden="true">
    <img src="/care-wide.webp" alt=""/>
    <HeartPulse/><Plane/>
  </div>
</aside>
<form key={String(signup)} onSubmit={async e=>{e.preventDefault();B(true);M('');setVisible(false);const fields=Object.fromEntries(new FormData(e.currentTarget))
if(cooldown){B(false);return}
try{
  if(signup){
    await jsonRequest('/api/v1/signup',{method:'POST',body:JSON.stringify(fields)})
    let account:Account
    try{
      account=await jsonRequest<Account>('/api/v1/login',{method:'POST',body:JSON.stringify({email:fields.email,password:fields.password})})
    }catch{
      navigate('/login',{replace:true,state:{created:true}})
      return
    }
    setCreated(true)
    await new Promise(resolve=>setTimeout(resolve,900))
    navigate('/app',{replace:true})
    U(account)
  }else{
    const account=await jsonRequest<Account>('/api/v1/login',{method:'POST',body:JSON.stringify(fields)})
    navigate(account.role==='admin'?'/admin':'/app',{replace:true})
    U(account)
  }
}catch(err){M((err as Error).message);if(err instanceof Error && 'retryAfter' in err)setCooldown(Number(err.retryAfter))}finally{B(false)}}}>
<h3>{signup?'Create your account':'Welcome back'}</h3>
<small>{signup?'Sign up as a patient to start planning your journey.':'Patients and administrators use the same sign-in. Use fictional medical data only.'}</small>
{signup&&<><label>Full name<input name="name" autoComplete="name" required minLength={2}/></label><label>Phone with country code<input name="phone" type="tel" placeholder="+442079460001" pattern="[+][1-9][0-9]{7,14}" required/></label><label>Home country<input name="country" autoComplete="country-name" required minLength={2}/></label><label>Departure city<input name="city" required minLength={2}/></label></>}
<label>Email<input name="email" type="email" autoComplete="email" required/></label>
<div className="password-field">
  <label htmlFor="access-password">Password</label>
  <div>
    <input id="access-password" name="password" type={visible?'text':'password'} placeholder={signup?'At least 8 characters':'Enter your password'} minLength={signup?8:1} autoComplete={signup?'new-password':'current-password'} required/>
    <button type="button" aria-label={visible?'Hide password':'Show password'} onClick={()=>setVisible(v=>!v)}>
      {visible?<EyeOff size={19}/>:<Eye size={19}/>}
    </button>
  </div>
</div>
{signup&&<div className="privacy"><ShieldCheck size={20}/>Admins receive your details only when you send a journey request. Use fictional medical data only.</div>}
{message&&<small role="status">{message}</small>}<button disabled={busy||cooldown>0}>{busy?'Please wait…':cooldown?`Wait ${cooldown}s`:signup?'Create account':'Sign in'}<ArrowRight size={18}/></button>
<Link key={String(signup)} to={signup?'/login':'/signup'} onClick={()=>M('')}>{signup?<>Already registered? <u>Sign in</u></>:'Create a patient account →'}</Link></form></div>
}
