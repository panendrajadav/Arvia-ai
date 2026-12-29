from datetime import datetime, timedelta, timezone
from decimal import Decimal, ROUND_HALF_UP
from uuid import UUID
from .config import get_settings
from .schemas import CostEstimate, CostItem, MedicalSummary
from .store import store
from .repositories.supabase import db
RATES = {"INR": Decimal("1"), "USD": Decimal("83"), "GBP": Decimal("105"), "EUR": Decimal("90")}
def to_inr(amount: Decimal, currency: str) -> Decimal: return (amount*RATES[currency]).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
def search_hospitals(specialty=None, city=None, budget=None):
    if db.configured:
        rows=db.select('hospitals', {'city':f'eq.{city}'} if city else {})
        doctors=db.select('doctors', {'specialty':f'eq.{specialty}'} if specialty else {})
        by_hospital={}
        for d in doctors: by_hospital.setdefault(d.get('hospital_id'),set()).add(d.get('specialty'))
        return [{**h,'specialties':sorted(x for x in by_hospital.get(h['id'],set()) if x)} for h in rows if not specialty or by_hospital.get(h['id'])]
    out=[]; doctors=list(store.tables["doctors"].values())
    for h in store.tables["hospitals"].values():
        if city and h["city"].lower()!=city.lower(): continue
        ss={d["specialty"] for d in doctors if d["hospital_id"]==h["id"]}
        if specialty and specialty.lower() not in {s.lower() for s in ss}: continue
        row=dict(h); row["specialties"]=sorted(ss); out.append(row)
    return out
def summarize_document(text: str) -> MedicalSummary:
    terms={"cardiology":"Cardiology","heart":"Cardiology","neurology":"Neurology","brain":"Neurology","orthop":"Orthopaedics","cancer":"Oncology","gastro":"Gastroenterology"}; lower=text.lower()
    specialties=sorted({v for k,v in terms.items() if k in lower}); conditions=[x.strip() for x in text.splitlines() if any(k in x.lower() for k in ["diagnos","condition","history"])]
    medications=[x.strip() for x in text.splitlines() if "medication" in x.lower() or "tablet" in x.lower()]
    return MedicalSummary(conditions=conditions, medications=medications, potential_specialties=specialties, missing_information=["Clinician-confirmed diagnosis","Current medication dosages"], uncertainty_notes=["Summary is extracted from supplied text only"])
def calculate_cost(case_id: UUID, hospital_id=None, doctor_id=None, hotel_id=None) -> CostEstimate:
    items=[CostItem(category="agency",label="Agency coordination fee",amount=get_settings().agency_coordination_fee,certainty="known")]
    if doctor_id and (d:=store.get("doctors",doctor_id)): items.append(CostItem(category="consultation",label="Consultation",amount=d["consultation_fee"],certainty="known"))
    if hospital_id: items.append(CostItem(category="treatment",label="Treatment package",amount=Decimal("350000"),certainty="estimated"))
    if hotel_id and (h:=store.get("hotels",hotel_id)): items.append(CostItem(category="accommodation",label="Accommodation estimate",amount=h["nightly_rate"]*21,certainty="estimated"))
    items += [CostItem(category="flight",label="International flight",certainty="unknown"),CostItem(category="visa",label="Visa expenses",certainty="unknown"),CostItem(category="transport",label="Local transportation",amount=Decimal("12000"),certainty="estimated")]
    known=sum((to_inr(i.amount,i.currency) for i in items if i.amount is not None and i.certainty=="known"),Decimal(0)); estimated=sum((to_inr(i.amount,i.currency) for i in items if i.amount is not None and i.certainty=="estimated"),Decimal(0))
    return CostEstimate(currency="INR",items=items,known_total=known,estimated_total=estimated,unknown_categories=[i.category for i in items if i.certainty=="unknown"])
def itinerary(case_id: UUID, appointment_id=None, *, proposed=None):
    a=store.get("appointments",appointment_id) if appointment_id else None; start=proposed or (a["starts_at"] if a else datetime.now(timezone.utc)+timedelta(days=30))
    return [{"type":"visa_readiness","date":(start-timedelta(days=30)).date().isoformat()},{"type":"arrival","date":(start-timedelta(days=3)).date().isoformat()},{"type":"appointment","date":start.date().isoformat()},{"type":"treatment_and_recovery","date":(start+timedelta(days=14)).date().isoformat()},{"type":"return_travel_subject_to_clinician_clearance","date":(start+timedelta(days=21)).date().isoformat()}]
def compare_quotations(case_id: UUID, hospital_ids=None):
    if db.configured:
        query={'hospital_id':f'in.({",".join(str(x) for x in hospital_ids)})'} if hospital_ids else {}
        query.update(case_id="is.null", is_synthetic="eq.true")
        quotes=db.select('hospital_quotations',query); items=db.select('quotation_items')
        by_quote={}
        for item in items: by_quote.setdefault(item['quotation_id'],[]).append(item)
        return [{"quotation_id":q['id'],"hospital_id":q['hospital_id'],"known_total":sum((Decimal(str(i['amount'])) for i in by_quote.get(q['id'],[]) if i.get('amount') is not None),Decimal(0)),"items":by_quote.get(q['id'],[]),"incomplete":any(i['inclusion_status']=='unspecified' for i in by_quote.get(q['id'],[])),"potential_additional_expenses":[i['label'] for i in by_quote.get(q['id'],[]) if i['inclusion_status']!='included']} for q in quotes]
    rows=[]
    for q in store.tables["quotations"].values():
        if hospital_ids and q["hospital_id"] not in hospital_ids: continue
        items=list(i for i in store.tables["quotation_items"].values() if i["quotation_id"]==q["id"])
        known=sum((i["amount"] for i in items if i["amount"] is not None),Decimal(0))
        rows.append({"quotation_id":q["id"],"hospital_id":q["hospital_id"],"known_total":known,"items":items,"incomplete":any(i["inclusion_status"]=="unspecified" for i in items),"potential_additional_expenses":[i["label"] for i in items if i["inclusion_status"]!="included"]})
    return rows
def visa_requirements(nationality: str):
    if db.configured:
        reqs=db.select('visa_requirements',{'nationality':f'eq.{nationality}'})
        items=db.select('visa_checklist_items'); return [{"requirement":r,"checklist":[x for x in items if x['requirement_id']==r['id']],"disclaimer":r['disclaimer']} for r in reqs]
    return [{"requirement":r,"checklist":[x for x in store.tables["visa_checklist"].values() if x["requirement_id"]==r["id"]],"disclaimer":r["disclaimer"]} for r in store.tables["visa_requirements"].values() if r["nationality"].lower()==nationality.lower()]
def reschedule(case_id: UUID, appointment_id: UUID, new_start: datetime):
    appointment=store.get("appointments",appointment_id)
    if not appointment or appointment["status"]!="available": raise ValueError("Appointment is unavailable")
    old=appointment["starts_at"]
    alerts=[{"severity":"warning","message":"Confirmed flight and hotel dates require patient approval after appointment change","affected_resources":["flight","hotel"]}]
    return {"appointment_id":appointment_id,"old_start":old,"new_start":new_start,"alerts":alerts,"approval_required":True,"itinerary":itinerary(case_id,appointment_id,proposed=new_start)}
def create_journey(case_id: UUID, hospital_id=None, doctor_id=None, appointment_id=None, treatment_days=14):
    j=store.add("journeys",case_id=case_id,hospital_id=hospital_id,doctor_id=doctor_id,appointment_id=appointment_id,status="planning",treatment_days=treatment_days)
    j["events"]=itinerary(case_id,appointment_id); j["cost_estimate"]=calculate_cost(case_id,hospital_id,doctor_id); return j
def handoff(case_id: UUID, approved: bool):
    if not approved: raise ValueError("Coordinator handoff requires patient approval")
    case=store.get("cases",case_id)
    if not case: raise ValueError("Case not found")
    return store.add("handoffs",case_id=case_id,summary={"case":case,"cost":calculate_cost(case_id).model_dump(mode="json"),"itinerary":itinerary(case_id)},status="requested",synthetic=True)
