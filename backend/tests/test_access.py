"""Offline access and fail-closed regression checks."""
from uuid import uuid4
import pytest
from fastapi.testclient import TestClient
from backend.app import main, live
from backend.app import accounts
import httpx

@pytest.mark.asyncio
async def test_auth_rate_limit_preserves_retry_after():
    transport = httpx.MockTransport(lambda request: httpx.Response(429, headers={"Retry-After":"45"}))
    async with httpx.AsyncClient(transport=transport) as c:
        with pytest.raises(accounts.HTTPException) as exc:
            await accounts.auth(c, "signup", {})
    assert exc.value.status_code == 429
    assert exc.value.headers["Retry-After"] == "45"

client = TestClient(main.app, headers={"X-Arvia":"workspace"})
base = "/api/v1/demo/"

def test_anonymous():
    session = client.get("/api/v1/me")
    assert session.status_code == 200 and session.json() is None
    assert session.headers["cache-control"] == "no-store"
    assert client.get(base+"workspace").status_code == 401
    assert client.get("/api/v1/admin/requests").status_code == 401

def test_missing_header():
    assert TestClient(main.app).post("/api/v1/logout").status_code == 403

@pytest.mark.parametrize("length,status",[(7,422),(8,200),(9,200)])
def test_signup_password_length(monkeypatch,length,status):
    async def mock_rest(*args,**kwargs):
        return str(uuid4())
    monkeypatch.setattr("backend.app.accounts.rest",mock_rest)
    body = dict(name="Demo User", email="synthetic@example.com", password="a"*length,
                country="Canada", city="Toronto", phone="+14165550100")
    assert client.post("/api/v1/signup",json=body).status_code == status

def test_signup_cannot_choose_admin():
    body = dict(name="Demo User", email="synthetic@example.com", password="synthetic-example",
                country="Canada", city="Toronto", phone="+14165550100", role="admin")
    assert client.post("/api/v1/signup",json=body).status_code == 422

@pytest.fixture
def patient(monkeypatch):
    async def identity(c, token):
        return {"role":"client","case":str(uuid4())}
    monkeypatch.setattr(main,"identity",identity)
    return client

@pytest.mark.parametrize("value",[False,"true",1,None])
def test_no_implicit_consent(patient,value):
    assert patient.post(base+"confirm",json={"action":"handoff","confirmed":value}).status_code == 422

def test_no_default_appointment(patient,monkeypatch):
    async def catalog(*args):
        return {"doctors":[{"id":str(uuid4()),"slots":[{"id":str(uuid4())}]}]}
    monkeypatch.setattr(live,"catalog",catalog)
    assert patient.post(base+"confirm",json={"action":"appointment","confirmed":True}).status_code == 422

def test_failed_document_never_saved(patient,monkeypatch):
    async def fail(*args):
        raise RuntimeError("provider unavailable")
    async def unexpected(*args,**kwargs):
        pytest.fail("Unexpected storage request")
    monkeypatch.setattr(live.GeminiProvider,"analyze_file",fail)
    monkeypatch.setattr(live,"rest",unexpected)
    for raw,status in [(b"wrong format",415),(b"%PDF-1.7",502)]:
        response=patient.post(base+"documents/analyze",files={"file":("test.pdf",raw,"application/pdf")})
        assert response.status_code == status

