import {useEffect,useState} from "react"
import {api,jsonRequest,type SelectionPayload as S,type WorkspaceData as Data} from "./api"
import type {Account} from "./Access"
type Estimate={hospital:string;doctor:string;departure:string;appointment:string;hotel:string;nights:number;total:number;costs:Record<string,number|null>;provisional_return:string;pending:string[]}
const airports:Record<string,string>={"United Kingdom":"LHR","United States":"JFK","United Arab Emirates":"DXB",Canada:"YYZ",Germany:"FRA"}
export function Review({data,s,update,account,refresh}:{data:Data;s:S;update:(v:S)=>void;account:Account;refresh:()=>Promise<void>}){
 const [msg,M]=useState(''),[busy,B]=useState(false),[estimate,E]=useState<Estimate>()
 const doctor=data.doctors.find(d=>d.id===s.doctor)
 const flights=data.flights.filter(f=>f.origin===airports[s.nation||'']&&data.trips.some(t=>t.doctor===s.doctor&&t.slot===s.slot&&t.flight===f.id))
 const flight=flights.find(f=>f.id===s.flight)
 const rooms=data.rooms.filter(r=>flight&&r.availability.some(a=>a.units>0&&a.available_from<=flight.departure_date&&a.available_to>=flight.return_date))
 const visa=data.visas.find(v=>v.nationality===s.nation)
 const slots=doctor?.slots.filter(a=>data.trips.some(t=>t.slot===a.id&&data.flights.some(f=>f.id===t.flight&&f.origin===airports[s.nation||''])))||[]
 useEffect(()=>{let active=true;E(undefined);if(s.slot&&s.quote&&s.room&&s.flight)jsonRequest<Estimate>('/api/v1/demo/estimate',{method:'POST',body:JSON.stringify(s)}).then(x=>{if(active)E(x)}).catch(e=>{if(active)M(e.message)});return()=>{active=false}},[s])
 function change(x:Partial<S>){M('');E(undefined);update({...s,...x})}
 function choice(label:string,key:keyof S,rows:string[][],clear:Partial<S>={}){
 return <label>{label}<select disabled={busy} value={String(s[key]||'')} onChange={e=>change({[key]:e.target.value||null,...clear})}><option value="">Choose {label.toLowerCase()}</option>{rows.map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>}
 function action(label:string,k:Parameters<typeof api.confirm>[0],ready:boolean){
 return <button disabled={busy||!ready} onClick={async()=>{
 if(!confirm(k==='handoff'?'Send your name, email, phone, location, report summaries and reviewed journey to Arvia administrators?':'Confirm this simulated '+k+' request?'))return
 B(true);M('Submitting…')
 try{await api.confirm(k,s);M(k==='handoff'?'Sent to admin inbox.':'Simulated '+k+' request saved.');await refresh()}catch(e){M((e as Error).message)}finally{B(false)}
 }}>{label}</button>}
 return <div className="review">
 {choice('Nationality','nation',data.visas.map(v=>[v.nationality,v.nationality]),{flight:null,room:null,checks:[],slot:null})}
 {choice('Doctor','doctor',data.doctors.map(d=>[d.id,d.name+' · '+d.specialty+' · '+d.hospitals.name]),{quote:null,slot:null,flight:null,room:null})}
 {choice('Quotation','quote',data.quotes.filter(q=>q.hospital_id===doctor?.hospital_id).map(q=>[q.id,q.quote_version+' · '+q.id.slice(0,6)]))}
 {data.quotes.find(q=>q.id===s.quote)?.quotation_items.map(i=><small key={i.category}>{i.label||i.category} · {i.inclusion_status} {i.amount!=null?'₹'+i.amount:''}</small>)}
 {choice('Appointment (UTC)','slot',slots.map(a=>[a.id,a.starts_at.slice(0,16).replace('T',' ')]),{flight:null,room:null})}
 {action('Confirm appointment','appointment',slots.some(a=>a.id===s.slot))}
 {visa?.visa_checklist_items.map(i=><label key={i.id}><input type="checkbox" disabled={busy} checked={s.checks.includes(i.id)} onChange={e=>change({checks:e.target.checked?[...s.checks,i.id]:s.checks.filter(x=>x!==i.id)})}/>{i.label}</label>)}
 {action('Request visa help','visa',!!visa)}
 {choice('Round trip','flight',flights.map(f=>[f.id,f.origin+' → '+f.destination+' · '+f.departure_date+' – '+f.return_date+' · $'+f.price]),{room:null})}
 {choice('Accommodation','room',rooms.map(r=>[r.id,r.hotel+' · '+r.category+' · ₹'+r.rate+'/night']))}
 {estimate&&<div><strong>{estimate.hospital} · {estimate.doctor}</strong><p>{estimate.departure} – {estimate.provisional_return} · {estimate.nights} nights at {estimate.hotel}. Return requires clinician clearance.</p>{Object.entries(estimate.costs).map(([k,v])=><div className="row" key={k}>{k}<b>{v===null?'Unknown':'₹'+v}</b></div>)}<h3>₹{estimate.total} + unknown costs</h3></div>}
 {action('Confirm travel','travel',!!estimate)}
 <small>Send to admin shares your journey and report summaries with your contact details<br/>{account.name} · {account.email} · {account.phone} · {account.city}, {account.country}</small>
 {action('Send to admin','handoff',!!estimate)}<strong role="status">{msg}</strong></div>
}
