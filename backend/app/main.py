from uuid import UUID
from fastapi import FastAPI, HTTPException, UploadFile, File, Request, Header
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from .config import get_settings
from .schemas import PatientCreate, CaseCreate, PreferencesUpdate, ChatRequest, BookingRequest, JourneyCreate, RescheduleRequest, HandoffRequest
from .store import store
from .services import search_hospitals, summarize_document, calculate_cost, itinerary, compare_quotations, visa_requirements, reschedule, create_journey, handoff
from .ai.provider import HostedLLMProvider, ProviderConfigurationError
from .ai.gemini import GeminiProvider
from .ai.orchestrator import Orchestrator
from .repositories.supabase import db
from .live import router as demo_router
app=FastAPI(title="Ariva AI Backend",version="1.0.0",description="Synthetic medical travel concierge API")
app.add_middleware(CORSMiddleware,allow_origins=["http://localhost:5173","http://127.0.0.1:5173"],allow_credentials=True,allow_methods=["*"],allow_headers=["*"])
app.include_router(demo_router)
orchestrator=Orchestrator()
def llm_provider(): return GeminiProvider() if get_settings().llm_provider=='gemini' else HostedLLMProvider()
def authorized_case(case_id: UUID, patient_id: UUID | None):
    case=store.get("cases",case_id)
    if not case: raise HTTPException(404,"Case not found")
    if patient_id is None or case["patient_id"] != patient_id: raise HTTPException(403,"Patient access denied")
    return case
@app.get("/health")
def health(): return {"status":"ok","app":get_settings().app_name,"demo_mode":get_settings().demo_mode}
@app.get("/ready")
def ready():
    s=get_settings()
    llm_ok=bool(s.gemini_api_key and s.gemini_model) if s.llm_provider=="gemini" else bool(s.llm_api_key and s.llm_base_url and s.llm_model)
    return {"status":"ready","supabase_configured":bool(s.supabase_url and s.supabase_service_role_key),"llm_provider":s.llm_provider,"llm_model":s.gemini_model if s.llm_provider=="gemini" else s.llm_model,"llm_configured":llm_ok}
@app.get("/api/v1/config/status")
def config_status(): return ready()
@app.post("/api/v1/patients")
def create_patient(p:PatientCreate): return store.add("patients",**p.model_dump())
@app.post("/api/v1/cases")
def create_case(p:CaseCreate):
    if not store.get("patients",p.patient_id): raise HTTPException(404,"Patient not found")
    return store.add("cases",**p.model_dump(),status="intake")
@app.get("/api/v1/cases/{case_id}")
def get_case(case_id:UUID,x_patient_id:UUID|None=Header(default=None)): return authorized_case(case_id,x_patient_id)
@app.patch("/api/v1/cases/{case_id}/preferences")
def update_preferences(case_id:UUID,p:PreferencesUpdate,x_patient_id:UUID|None=Header(default=None)):
    r=authorized_case(case_id,x_patient_id)
    r.update({k:v for k,v in p.model_dump().items() if v is not None}); return r
@app.post("/api/v1/cases/{case_id}/documents")
async def upload_document(case_id:UUID,file:UploadFile=File(...),x_patient_id:UUID|None=Header(default=None)):
    authorized_case(case_id,x_patient_id)
    if file.content_type not in {"text/plain","application/pdf","image/png","image/jpeg"}: raise HTTPException(415,"Unsupported document type")
    data=await file.read(get_settings().max_upload_size_mb*1024*1024+1)
    if len(data)>get_settings().max_upload_size_mb*1024*1024: raise HTTPException(413,"Document exceeds upload limit")
    return store.add("documents",case_id=case_id,filename=file.filename,content_type=file.content_type,size_bytes=len(data),storage_private=True,status="received",synthetic=True)
@app.post("/api/v1/documents/analyze")
def analyze_document(text:str): return summarize_document(text)
@app.get("/api/v1/discovery/hospitals")
def hospitals(specialty:str|None=None,city:str|None=None): return search_hospitals(specialty,city)
@app.get("/api/v1/discovery/doctors")
def doctors(specialty:str|None=None,city:str|None=None):
    if db.configured:
        params={};
        if specialty: params['specialty']=f'eq.{specialty}'
        if city: params['city']=f'eq.{city}'
        return db.select('doctors',params)
    return [d for d in store.tables["doctors"].values() if (not specialty or d["specialty"].lower()==specialty.lower()) and (not city or d["city"].lower()==city.lower())]
@app.get("/api/v1/appointments")
def appointments(doctor_id:UUID|None=None):
    if db.configured: return db.select('appointment_slots',{'doctor_id':f'eq.{doctor_id}'} if doctor_id else {})
    return [a for a in store.tables["appointments"].values() if not doctor_id or a["doctor_id"]==doctor_id]
@app.get("/api/v1/travel/flights")
def flights(origin:str|None=None):
    if db.configured: return db.select('flights',{'origin':f'eq.{origin}'} if origin else {})
    return [f for f in store.tables["flights"].values() if not origin or f["origin"]==origin]
@app.get("/api/v1/travel/hotels")
def hotels(city:str|None=None,stars:int|None=None):
    if db.configured:
        params={};
        if city: params['city']=f'eq.{city}'
        if stars: params['stars']=f'eq.{stars}'
        return db.select('hotels',params)
    return [h for h in store.tables["hotels"].values() if (not city or h["city"].lower()==city.lower()) and (not stars or h["stars"]==stars)]
@app.post("/api/v1/journeys/cost")
def journey_cost(case_id:UUID,hospital_id:UUID|None=None,doctor_id:UUID|None=None,hotel_id:UUID|None=None,x_patient_id:UUID|None=Header(default=None)):
    authorized_case(case_id,x_patient_id); return calculate_cost(case_id,hospital_id,doctor_id,hotel_id)
@app.post("/api/v1/journeys/itinerary")
def journey_itinerary(case_id:UUID,appointment_id:UUID|None=None,x_patient_id:UUID|None=Header(default=None)):
    authorized_case(case_id,x_patient_id); return itinerary(case_id,appointment_id)
@app.post("/api/v1/journeys")
def create_journey_endpoint(p:JourneyCreate,x_patient_id:UUID|None=Header(default=None)):
    authorized_case(p.case_id,x_patient_id)
    return create_journey(p.case_id,p.hospital_id,p.doctor_id,p.appointment_id,p.treatment_days)
@app.get("/api/v1/quotations/compare")
def quotation_compare(case_id:UUID,x_patient_id:UUID|None=Header(default=None)):
    authorized_case(case_id,x_patient_id); return compare_quotations(case_id)
@app.get("/api/v1/visa/requirements")
def visa_requirement_endpoint(nationality:str): return visa_requirements(nationality)
@app.post("/api/v1/journeys/reschedule")
def reschedule_endpoint(p:RescheduleRequest,x_patient_id:UUID|None=Header(default=None)):
    authorized_case(p.case_id,x_patient_id)
    try: return reschedule(p.case_id,p.appointment_id,p.new_start)
    except ValueError as e: raise HTTPException(409,str(e))
@app.post("/api/v1/coordinator/handoff")
def handoff_endpoint(p:HandoffRequest,x_patient_id:UUID|None=Header(default=None)):
    authorized_case(p.case_id,x_patient_id)
    try: return handoff(p.case_id,p.approved)
    except ValueError as e: raise HTTPException(400,str(e))
@app.post("/api/v1/bookings")
def booking(p:BookingRequest,x_patient_id:UUID|None=Header(default=None)):
    authorized_case(p.case_id,x_patient_id)
    if not p.confirmed: raise HTTPException(400,"Explicit confirmation is required")
    if p.idempotency_key in store.idempotency: return store.idempotency[p.idempotency_key]
    table={"flight":"flights","hotel":"hotels","appointment":"appointments"}[p.resource_type]
    if not store.get(table,p.resource_id): raise HTTPException(404,"Resource not found")
    r=store.add("bookings",**p.model_dump(),status="simulated",synthetic=True); store.idempotency[p.idempotency_key]=r; return r
@app.post("/api/v1/chat")
async def chat(p:ChatRequest):
    conversation_id=p.session_id or UUID(int=0)
    history=store.conversations.setdefault(conversation_id,[]); history.append({"role":"user","content":p.message})
    try: r=await llm_provider().complete(history,orchestrator.definitions())
    except ProviderConfigurationError as e: raise HTTPException(503,str(e))
    except RuntimeError as e: raise HTTPException(502,str(e))
    history.append({"role":"assistant","content":r.text})
    return {"message":r.text,"usage":r.usage,"model":r.model,"tool_calls":[c.__dict__ for c in r.tool_calls],"session_id":str(conversation_id)}
@app.get("/api/v1/chat/stream")
async def chat_stream():
    async def events():
        try:
            async for chunk in llm_provider().stream([],orchestrator.definitions()): yield f"event: message\ndata: {chunk.text}\n\n"
        except ProviderConfigurationError as e: yield f"event: error\ndata: {e}\n\n"
    return StreamingResponse(events(),media_type="text/event-stream")
