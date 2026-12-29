from fastapi.testclient import TestClient
from backend.app.main import app
from backend.app.store import store
from backend.app.services import calculate_cost,summarize_document
from backend.app.ai.provider import HostedLLMProvider
from backend.app.ai.orchestrator import Orchestrator
from uuid import uuid4
import pytest
from backend.app import main
client=TestClient(app,headers={"X-Arvia":"workspace"})

@pytest.fixture(autouse=True)
def authenticated_client(monkeypatch):
    owner=str(uuid4())
    async def identity(c, token):
        return {"case":owner,"role":"client"}
    monkeypatch.setattr(main,"identity",identity)

def test_health_and_seed_counts():
    assert client.get('/health').status_code==200; assert len(store.tables['hospitals'])==15; assert len(store.tables['doctors'])==30; assert len(store.tables['appointments'])==150; assert len(store.tables['hotels'])==25; assert len(store.tables['flights'])==100
def test_filtering_and_document_summary():
    assert len(client.get('/api/v1/discovery/hospitals?city=Hyderabad').json())==3; assert 'Cardiology' in summarize_document('History: hypertension\nMedication: tablet X\nheart symptoms').potential_specialties
def test_unknown_costs_not_zero():
    e=calculate_cost(uuid4()); assert 'flight' in e.unknown_categories; assert e.known_total==50000
def test_confirmation_and_idempotency():
    p=client.post('/api/v1/patients',json={'full_name':'Synthetic Patient','nationality':'United Kingdom'}).json(); c=client.post('/api/v1/cases',json={'patient_id':p['id']}).json(); f=next(iter(store.tables['flights'])); body={'case_id':c['id'],'resource_type':'flight','resource_id':str(f),'confirmed':False,'idempotency_key':'test-key-001'}; headers={'X-Patient-Id':p['id']}; assert client.post('/api/v1/bookings',json=body,headers=headers).status_code==400; body['confirmed']=True; a=client.post('/api/v1/bookings',json=body,headers=headers).json(); assert a['id']==client.post('/api/v1/bookings',json=body,headers=headers).json()['id']
def test_missing_llm_configuration(monkeypatch):
    from backend.app.config import get_settings
    monkeypatch.setattr(get_settings(), 'gemini_api_key', None)
    assert client.post('/api/v1/chat',json={'message':'hello'}).status_code==503
def test_native_tool_call_parsing_and_allowlist():
    parsed=HostedLLMProvider._parse({'model':'glm-5.3-flash','message':{'content':'','tool_calls':[{'id':'x','function':{'name':'search_hospitals','arguments':'{"city":"Hyderabad"}'}}]},'eval_count':4})
    assert parsed.model=='glm-5.3-flash' and parsed.usage==4 and parsed.tool_calls[0].arguments=={'city':'Hyderabad'}
    assert len(Orchestrator().definitions())==24
    try: Orchestrator().execute_tool('arbitrary_sql',{})
    except ValueError: pass
    else: raise AssertionError('tool allowlist bypassed')
def test_quotation_visa_journey_reschedule_and_handoff():
    p=client.post('/api/v1/patients',json={'full_name':'Journey Patient','nationality':'United Kingdom'}).json(); c=client.post('/api/v1/cases',json={'patient_id':p['id']}).json(); headers={'X-Patient-Id':p['id']}
    assert len(client.get('/api/v1/quotations/compare',params={'case_id':c['id']},headers=headers).json())==40
    assert len(client.get('/api/v1/visa/requirements',params={'nationality':'United Kingdom'}).json()[0]['checklist'])==5
    doctor=next(iter(store.tables['doctors'].values())); appointment=next(a for a in store.tables['appointments'].values() if a['doctor_id']==doctor['id'])
    journey=client.post('/api/v1/journeys',json={'case_id':c['id'],'doctor_id':str(doctor['id']),'appointment_id':str(appointment['id'])},headers=headers); assert journey.status_code==200 and len(journey.json()['events'])==5
    moved=client.post('/api/v1/journeys/reschedule',json={'case_id':c['id'],'appointment_id':str(appointment['id']),'new_start':'2030-01-01T10:00:00Z'},headers=headers); assert moved.status_code==200 and moved.json()['approval_required']
    assert client.post('/api/v1/coordinator/handoff',json={'case_id':c['id'],'approved':False},headers=headers).status_code==400
    assert client.post('/api/v1/coordinator/handoff',json={'case_id':c['id'],'approved':True},headers=headers).status_code==200
def test_patient_isolation():
    p=client.post('/api/v1/patients',json={'full_name':'Private Patient','nationality':'Canada'}).json(); c=client.post('/api/v1/cases',json={'patient_id':p['id']}).json(); other=client.post('/api/v1/patients',json={'full_name':'Other Patient','nationality':'Germany'}).json()
    assert client.get(f"/api/v1/cases/{c['id']}",headers={'X-Patient-Id':other['id']}).status_code==403
