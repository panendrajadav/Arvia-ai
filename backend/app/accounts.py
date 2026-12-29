from uuid import UUID
import asyncio
import hashlib
import hmac
import secrets
import time
from collections import defaultdict, deque
from threading import Lock
from datetime import datetime, timedelta, timezone
import httpx
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field, ConfigDict, ValidationError
from .config import get_settings
from .live import rest

accounts = APIRouter(prefix="/api/v1")
settings = get_settings()
attempts = defaultdict(deque)
attempt_lock = Lock()


def limit_attempts(request, action, limit):
    key = (action, request.client.host if request.client else "unknown")
    now = time.monotonic()
    with attempt_lock:
        queue = attempts[key]
        while queue and queue[0] <= now - 60:
            queue.popleft()
        if len(queue) >= limit:
            raise HTTPException(429, "Please wait before trying again.",
                                headers={"Retry-After": str(max(1, int(60 - (now - queue[0])) + 1))})
        queue.append(now)


def password_hash(password, salt=None):
    salt = salt or secrets.token_hex(16)
    digest = hashlib.scrypt(password.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1)
    return salt + ":" + digest.hex()


def token_hash(token):
    return hashlib.sha256(token.encode()).hexdigest()


class Login(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: str = Field(pattern=r"^[^\s@]+@[^\s@]+\.[^\s@]+$", max_length=254)
    password: str = Field(min_length=1, max_length=128)


class Contact(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    name: str = Field(min_length=2, max_length=90)
    phone: str = Field(pattern=r"^\+[1-9][0-9]{7,14}$")
    country: str = Field(min_length=2, max_length=60)
    city: str = Field(min_length=2, max_length=80)


class Signup(Login, Contact):
    model_config = ConfigDict(str_strip_whitespace=False, extra="forbid")
    password: str = Field(min_length=8, max_length=128)


async def auth(c, path, body=None, token=None):
    headers = {"apikey": settings.supabase_publishable_key}
    if token:
        headers["Authorization"] = "Bearer " + token
    try:
        r = await c.request("GET" if body is None else "POST",
            settings.supabase_url.rstrip("/")+"/auth/v1/"+path, headers=headers, json=body)
    except httpx.HTTPError:
        raise HTTPException(503, "Authentication unavailable") from None
    if r.status_code == 429:
        retry = r.headers.get("Retry-After")
        seconds = int(retry) if retry and retry.isdigit() else 60
        raise HTTPException(429, "Authentication rate limit reached. Please wait before trying again.",
                            headers={"Retry-After": str(max(1, seconds))})
    if not r.is_success:
        raise HTTPException(400 if path=="signup" else 401,
            "Signup failed. Check your details." if path=="signup" else "Sign in again with a verified email and password.")
    return r.json() if r.content else {}


async def identity(c, token):
    if not token:
        raise HTTPException(401,"Sign in required")
    if token.startswith("p."):
        sessions = await rest(c,"patient_sessions",{
            "token_hash":"eq."+token_hash(token),"expires_at":"gt."+datetime.now(timezone.utc).isoformat(),
            "select":"patient_credentials(email,phone,case_id,patient_cases(patient_profiles(full_name,nationality,origin_city)))",
        })
        if not sessions:
            raise HTTPException(401,"Session expired")
        row=sessions[0]["patient_credentials"]
        profile=row["patient_cases"]["patient_profiles"]
        return dict(role="client",case=row["case_id"],email=row["email"],phone=row["phone"],
                    name=profile["full_name"],country=profile["nationality"],city=profile["origin_city"])
    user = await auth(c, "user", token=token)
    if not user.get("email_confirmed_at") or user.get("is_anonymous"):
        raise HTTPException(403,"Verify your email first")
    uid = str(UUID(user["id"]))
    filters = {"user_id":"eq."+uid}
    if await rest(c,"admins",filters):
        return dict(role="admin",email=user["email"])
    rows = await rest(c,"clients",{**filters,"select":"case_id,phone,patient_cases(patient_profiles(full_name,nationality,origin_city))"})
    if rows:
        row = rows[0]
        profile = row["patient_cases"]["patient_profiles"]
        return dict(role="client",case=row["case_id"],email=user["email"],phone=row["phone"],
                    name=profile["full_name"],country=profile["nationality"],city=profile["origin_city"])
    try:
        info = Contact.model_validate(user.get("user_metadata",{}).get("contact"))
    except ValidationError:
        raise HTTPException(403,"Account needs a complete client profile") from None
    case = await rest(c,"rpc/register_client",body=dict(uid=uid, contact_name=info.name,
        contact_email=user["email"],contact_phone=info.phone,country=info.country,city=info.city))
    return dict(role="client",case=case,email=user["email"],**info.model_dump())


@accounts.post("/signup")
async def signup(data: Signup, request: Request):
    limit_attempts(request, "signup", 10)
    async with httpx.AsyncClient(timeout=20) as c:
        hashed=await asyncio.to_thread(password_hash,data.password)
        await rest(c,"rpc/register_password_patient",body=dict(contact_name=data.name,
            contact_email=data.email.lower(),contact_phone=data.phone,country=data.country,
            city=data.city,hashed_password=hashed))
    return {"status":"created"}


@accounts.post("/login")
async def login(data: Login,request:Request,response:Response):
    limit_attempts(request, "login", 20)
    async with httpx.AsyncClient(timeout=20) as c:
        rows=await rest(c,"patient_credentials",{"email":"eq."+data.email.lower(),"select":"password_hash"})
        if rows:
            stored=rows[0]["password_hash"]
            salt=stored.split(":",1)[0]
            candidate=await asyncio.to_thread(password_hash,data.password,salt)
            if not hmac.compare_digest(stored,candidate):
                raise HTTPException(401,"Invalid email or password")
            token="p."+secrets.token_urlsafe(32)
            await rest(c,"patient_sessions",body=dict(token_hash=token_hash(token),email=data.email.lower(),
                expires_at=(datetime.now(timezone.utc)+timedelta(hours=1)).isoformat()))
            account=await identity(c,token)
            response.set_cookie("arvia_access",token,httponly=True,secure=request.url.scheme=="https",
                samesite="strict",path="/api",max_age=3600)
            return account
        session = await auth(c,"token?grant_type=password",data.model_dump())
        token = session["access_token"]
        account = await identity(c,token)
        response.set_cookie("arvia_access",token,httponly=True,secure=request.url.scheme=="https",
            samesite="strict",path="/api",max_age=session["expires_in"])
        return account


@accounts.post("/logout")
async def logout(request:Request,response:Response):
    response.delete_cookie("arvia_access",path="/api")
    if token:=request.cookies.get("arvia_access"):
        async with httpx.AsyncClient(timeout=12) as c:
            if token.startswith("p."):
                await rest(c,"patient_sessions",{"token_hash":"eq."+token_hash(token)},method="DELETE")
                return {"status":"signed_out"}
            try:
                await auth(c,"logout?scope=local",{},token)
            except HTTPException:
                pass
    return {"status":"signed_out"}


@accounts.get("/me")
def me(request:Request):
    return request.state.account


@accounts.get("/admin/requests")
async def inbox(request:Request):
    if request.state.account["role"]!="admin":
        raise HTTPException(403,"Admin only")
    async with httpx.AsyncClient(timeout=20) as c:
        return await rest(c,"coordinator_handoffs",{"submission_key":"not.is.null",
            "select":"id,created_at,status,summary","order":"created_at.desc"})

