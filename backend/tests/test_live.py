"""Opt-in. Creates disposable synthetic accounts on the Arvia development project."""
import os
import secrets
from uuid import uuid4
import httpx
import pytest
from fastapi.testclient import TestClient
from backend.app.main import app
from backend.app.config import get_settings

@pytest.mark.skipif(os.getenv("ARVIA_LIVE")!="1", reason="requires demo credentials")
def test_live_journey():
    s=get_settings()
    assert s.supabase_url.rstrip("/")=="https://xsreluhwkgapbeapxkac.supabase.co"
    headers={"apikey":s.supabase_service_role_key,"Authorization":"Bearer "+s.supabase_service_role_key}
    admin=httpx.Client(base_url=s.supabase_url,headers=headers,timeout=35)
    users=[]
    def account(role):
        credentials=dict(email=f"arvia-{uuid4().hex}@example.com",password=secrets.token_urlsafe(24)+"Aa2!")
        contact=dict(name="Synthetic Traveler",country="United Kingdom",city="London",phone="+442079460001")
        created=admin.post("/auth/v1/admin/users",json={**credentials,"email_confirm":True,"user_metadata":{"contact":contact}})
        assert created.is_success,created.status_code
        uid=created.json()["id"]
        users.append(uid)
        if role=="admin":
            assert admin.post("/rest/v1/admins",json={"user_id":uid}).is_success
        c=TestClient(app,headers={"X-Arvia":"workspace"})
        result=c.post("/api/v1/login",json=credentials)
        print("login",role,result.status_code,flush=True)
        assert result.is_success and result.json()["role"]==role
        return c
    def check(r,step):
        print(step,r.status_code,r.json().get("detail","") if not r.is_success else "",flush=True)
        assert r.is_success
        return r.json()
    base="/api/v1/demo/"
    try:
        client=account("client")
        assert client.get("/api/v1/admin/requests").status_code==403
        ws=check(client.get(base+"workspace"),"workspace")
        print("trips",len(ws["trips"]),flush=True)
        doc=check(client.post(base+"documents/analyze",files={"file":("demo.txt",b"Synthetic patient, documented coronary artery disease. Cardiology review requested. Medications unknown.","text/plain")}),"report")
        assert doc["summary"]["clinician_review_required"]
        chat=check(client.post(base+"chat",json={"message":"I am from London with a previously documented heart condition, budget INR 800000. Show available Hyderabad cardiology doctors and visa checklist."}),"Gemini")
        print(chat["model"],chat["lookups"],list(chat["cards"]),flush=True)
        assert chat["lookups"]
        rows=chat["cards"]["doctors"]
        assert rows and all(any(d["id"]==r["id"] and d["name"]==r["name"] for d in ws["doctors"]) for r in rows)
        d=next(d for d in ws["doctors"] if d["specialty"]=="Cardiology" and any(t["doctor"]==d["id"] and any(f["origin"]=="LHR" and f["id"]==t["flight"] for f in ws["flights"]) for t in ws["trips"]))
        trip=next(t for t in ws["trips"] if t["doctor"]==d["id"] and any(f["origin"]=="LHR" and f["id"]==t["flight"] for f in ws["flights"]))
        q=next(x for x in ws["quotes"] if x["hospital_id"]==d["hospital_id"])
        sel=dict(doctor=d["id"],quote=q["id"],slot=trip["slot"],flight=trip["flight"],room=ws["rooms"][0]["id"],nation="United Kingdom")
        estimate=check(client.post(base+"estimate",json=sel),"estimate")
        assert float(estimate["total"])==sum(float(x) for x in estimate["costs"].values() if x is not None)
        print("estimate",estimate["total"],estimate["nights"],flush=True)
        assert client.post(base+"confirm",json=dict(**sel,action="travel",confirmed=True)).status_code==409
        for action in ["appointment","visa","travel","handoff"]:
            check(client.post(base+"confirm",json=dict(**sel,action=action,confirmed=True)),action)
        assert client.post(base+"confirm",json=dict(**sel,action="handoff",confirmed=True)).status_code==409
        saved=check(client.get(base+"workspace"),"history")
        assert len(saved["bookings"])==3 and len(saved["chats"][0]["messages"])==2
        other=account("client")
        assert other.post(base+"chat",json={"conversation_id":chat["conversation_id"],"message":"Hello"}).status_code==404
        manager=account("admin")
        inbox=check(manager.get("/api/v1/admin/requests"),"admin inbox")
        assert any(x["id"]==saved["handoffs"][0]["id"] and x["summary"]["contact"]["phone"]=="+442079460001" for x in inbox)
        assert manager.get(base+"workspace").status_code==403
        assert client.post("/api/v1/logout").is_success and client.get(base+"workspace").status_code==401
    finally:
        for uid in users:
            entries=admin.get("/rest/v1/clients",params={"user_id":"eq."+uid}).raise_for_status().json()
            for entry in entries:
                for table in ("execution_runs","simulated_bookings"):
                    admin.delete("/rest/v1/"+table,params={"case_id":"eq."+entry["case_id"]}).raise_for_status()
            admin.delete("/auth/v1/admin/users/"+uid).raise_for_status()
        admin.close()

