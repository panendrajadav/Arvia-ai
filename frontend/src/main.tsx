import '@fontsource-variable/dm-sans'
import './style.css'
import {createRoot} from 'react-dom/client'
import {BrowserRouter,Routes,Route,Link,useLocation} from 'react-router-dom'
import {motion,MotionConfig} from 'motion/react'
import {useState,useLayoutEffect} from 'react'
import {ArrowUpRight,ArrowDown,Plane,HeartPulse,CalendarDays,Hotel,Menu,Flower,Globe2,Files,Stethoscope,ClipboardList,Headphones} from 'lucide-react'
import gsap from 'gsap'
import {ScrollTrigger} from 'gsap/ScrollTrigger'
import {initial,estimate,money,start,day} from './mock'
import Workspace from './Workspace'
gsap.registerPlugin(ScrollTrigger)
export const logo=<Link className="logo" to="/"><Flower size={38} strokeWidth={3}/>Ariva AI</Link>
const cta=<Link className="btn" to="/app">Start your journey <ArrowUpRight size={19}/></Link>
const nav=['How it works','Our services','Why Ariva','FAQs']
const services=['Medical reports','Hospital discovery','Quote comparison','Appointments','Medical visas','Flights & hotels','Itinerary changes','Human support']
const faq=['How does Ariva AI work?','Can I upload medical reports?','Can I compare hospitals?','How are costs estimated?','Can you help with visas and flights?','What if my appointment changes?','Can I speak to a coordinator?','Does Ariva diagnose conditions?']
const answers=['Start in chat and follow the suggested planning steps.','Use synthetic samples only. Files stay in this browser session.','Select two hospitals to compare package details.','We add sample package, travel and coordination charges. Extras may apply.','Explore a sample checklist and round-trip options.','Preview shifted dates and fares before confirming.','The journey page simulates a handoff request.','No. Clinicians make all medical decisions.']
function Home(){
const [open,O]=useState(false),[date,D]=useState(start),[hotel,H]=useState(1)
const {events,costs,total}=estimate({...initial,date,hotel})
useLayoutEffect(()=>{const mm=gsap.matchMedia()
mm.add('(prefers-reduced-motion:no-preference)',()=>{
gsap.from('h1 span',{yPercent:110,stagger:.12,duration:.85,ease:'power4.out'})
gsap.from('.portrait img,.tag',{opacity:0,y:40,stagger:.12,duration:.8})
gsap.to('.bloom',{rotation:50,scrollTrigger:{trigger:'.hero',start:'top top',scrub:true}})
for(const section of document.querySelectorAll('section,footer'))gsap.from(section.querySelectorAll('h2,.card'),{scrollTrigger:{trigger:section,start:'top 85%'},opacity:0,y:48,stagger:.08,duration:.7})
})
return ()=>mm.revert()},[])
const links=nav.map((x,i)=><a key={x} href={'#s'+i} onClick={()=>O(false)}>{x}</a>)
return <><header>{logo}<nav className={open?'open':''}>{links}</nav>{cta}<button className="menu" aria-label="Menu" onClick={()=>O(!open)}><Menu/></button></header>
<div className="hero"><article><b className="flex items-center gap-2"><Globe2 size={18}/> AI medical travel concierge</b>
<h1>{['Better care.','Beyond','borders.'].map(t=><div key={t}><span>{t}</span></div>)}</h1>
<p>Find the right specialist, compare treatment costs and plan your entire trip to India in one conversation.</p>
<div className="flex flex-wrap gap-3">{cta}<a className="btn light" href="#s0">How it works <ArrowDown size={18}/></a></div></article>
<div className="portrait"><svg aria-hidden="true" className="bloom" viewBox="0 0 600 600">{Array.from({length:10},(_,i)=><ellipse key={i*36} cx="300" cy="158" rx="65" ry="142" transform={'rotate('+i*36+' 300 300)'} fill="none" stroke="white" strokeWidth="33"/>)}</svg><img src="/portrait.webp" alt="Smiling woman wearing glasses"/>{[HeartPulse,Plane,CalendarDays,Hotel].map((Icon,i)=><Link key={services[i]} to={['/app/hospitals','/app/travel','/app/appointments','/app/travel'][i]} className={'tag t'+i}><Icon/>{['Specialists','Flights','Appointments','Hotels'][i]}</Link>)}</div></div>
<section className="dark"><h2>Getting treatment abroad shouldn’t feel overwhelming.</h2><p>Which specialist fits your budget? Does the quote cover recovery? Can your visa, flights and hotel line up with your appointment?</p></section>
<section className="split"><h2>One conversation.<br/>Your entire medical journey.</h2><div className="card"><small>Ariva AI · Scripted preview</small><p className="bubble">I’m in London. Can I find heart care under ₹8 lakh?</p><p>Compare Lotus Grove and Orchid Park in Hyderabad. Then we can check room charges and flights from London.</p>{cta}</div></section>
<section id="s1" className="mint"><h2>Care meets travel.</h2><div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">{[Files,Stethoscope,ClipboardList,CalendarDays,Globe2,Plane,Hotel,Headphones].map((Icon,i)=><Link className="card" key={services[i]} to={'/app/'+['documents','hospitals','quotations','appointments','visa','travel','journey','journey'][i]}><Icon size={44}/><h3>{services[i]}</h3>Explore ↗</Link>)}</div></section>
<section id="s0" className="split"><h2 className="sticky top-12 self-start">How it works</h2><div>{['Tell us about your needs','Upload a sample report','Explore hospitals and doctors','Compare quotations','Plan flights and accommodation','Review your journey','Connect with a coordinator'].map((x,i)=><h3 className="card" key={x}>0{i+1}　{x}</h3>)}</div></section>
<section className="split lilac"><div><h2>Know what your journey could cost.</h2><select aria-label="Accommodation" value={hotel} onChange={e=>H(+e.target.value)}>{['Budget','Three star','Five star'].map((x,i)=><option key={x} value={i}>{x}</option>)}</select><p>Illustrative figures only. Additional medical expenses may apply. Savings aren’t guaranteed.</p></div><div className="card">{Object.entries(costs).map(([x,v])=><div key={x} className="row">{x}<b>{money(v)}</b></div>)}<h3>India trip {money(total)}</h3><progress max={2000000} value={total}/>Home treatment ₹20,00,000<h3>Potential savings {money(2000000-total)}</h3></div></section>
<section className="split"><div><h2>One date changes. What moves?</h2><button onClick={()=>D(date===start?day(start,5):start)}>{date===start?'Move appointment by five days':'Reset dates'}</button><p>Review flights, hotel and visa validity. Weekend consultations add ₹8,000 to sample fares.</p></div><div>{events.map(([x,v])=><motion.div initial={{x:20}} animate={{x:0}} className="row" key={v+x}>{x}<b>{v}</b></motion.div>)}<h3>Estimate {money(total)}</h3></div></section>
<section id="s2" className="mint"><h2>Intelligent assistance.<br/>Human care.</h2><p>Clinicians make medical decisions. You approve changes. A coordinator can help resolve open questions. Use synthetic records only in this demo.</p></section>
<section id="s3"><h2>Frequently asked questions</h2>{faq.map((x,i)=><details key={x}><summary>{x}</summary><motion.p initial={{opacity:0}} whileInView={{opacity:1}}>{answers[i]}</motion.p></details>)}</section>
<footer className="dark"><h2>Your journey to better care starts here.</h2>{cta}<div className="card flex flex-wrap items-center gap-5">{logo}{links}<Link to="/app/journey">Coordinator</Link><small>Synthetic prototype · No real bookings or medical advice</small></div></footer></>}
function Site(){const {pathname}=useLocation();useLayoutEffect(()=>window.scrollTo(0,0),[pathname]);return <Routes><Route path="/" element={<Home/>}/><Route path="/app/*" element={<Workspace/>}/></Routes>}
createRoot(document.getElementById('root')!).render(<MotionConfig reducedMotion="user"><BrowserRouter><Site/></BrowserRouter></MotionConfig>)
