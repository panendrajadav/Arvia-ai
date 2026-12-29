"""Synthetic patient workspace. No client-supplied patient IDs or table names."""
import asyncio
import hashlib
import json
import re
import secrets
import time
from datetime import date, timedelta, datetime
from decimal import Decimal
from uuid import UUID
from typing import Literal

import httpx
from fastapi import APIRouter, Request, Response, HTTPException, UploadFile, File, Form
from pydantic import BaseModel, Field
from .config import get_settings
from .repositories.supabase import db
from .services import summarize_document
from .ai.gemini import GeminiProvider
from .ai.provider import ProviderConfigurationError

router = APIRouter(prefix="/api/v1/demo")
settings = get_settings()
cache = {}
lock = asyncio.Lock()

ALLOWED_TYPES = {"text/plain", "application/pdf", "image/png", "image/jpeg"}


def _suggest_page(user_msg: str, reply_text: str) -> int:
    combined = f"{user_msg}\n{reply_text}".lower()
    patterns = [
        (1, r"report|upload|document|lab|scan|prescription|summary"),
        (3, r"quote|quotation|package|inclusion|excluded|unspecified"),
        (4, r"appointment|slot|schedule|reschedul|book.*consult"),
        (5, r"visa|passport|invitation|checklist|immigration"),
        (6, r"flight|hotel|stay|room|airport|transport|travel"),
        (7, r"cost|budget|price|estimate|total|savings|gbp|inr|usd"),
        (8, r"journey|itinerary|coordinator|handoff|timeline"),
        (2, r"hospital|doctor|specialist|cardiol|neurol|orthop|oncol|gastro"),
    ]
    for idx, pat in patterns:
        if re.search(pat, user_msg.lower()):
            return idx
    for idx, pat in patterns:
        if re.search(pat, combined):
            return idx
    return 2


async def rest(client, table, filters=None, body=None, method=None):
    if not db.configured:
        raise HTTPException(503, "Supabase configuration missing")
    verb = method or ("POST" if body is not None else "GET")
    try:
        r = await client.request(
            verb,
            f"{db.url}/rest/v1/{table}",
            params=filters,
            headers={
                "apikey": db.key,
                "Authorization": "Bearer " + db.key,
                "Prefer": "return=representation",
            },
            json=body,
        )
        if r.status_code == 409:
            raise HTTPException(409, "This request was already submitted")
        r.raise_for_status()
        return r.json()
    except httpx.HTTPError:
        raise HTTPException(503, "Supabase unavailable. Please retry.") from None


async def catalog(client, fresh=False):
    async with lock:
        if not fresh and cache.get("until", 0) > time.monotonic():
            return cache["data"]
        queries = {
            "doctors": {
                "select": "*,hospitals(id,name,city,facilities),appointment_slots(id,starts_at,status)",
                "is_synthetic": "eq.true",
                "order": "name",
            },
            "hospital_quotations": {
                "select": "*,quotation_items(category,label,amount,inclusion_status,currency)",
                "case_id": "is.null",
                "is_synthetic": "eq.true",
                "order": "id",
            },
            "flights": {
                "origin": "eq.LHR",
                "destination": "eq.HYD",
                "is_synthetic": "eq.true",
                "order": "departure_date",
            },
            "hotels": {
                "select": "*,hotel_room_categories(*,hotel_availability(*))",
                "city": "eq.Hyderabad",
                "is_synthetic": "eq.true",
                "order": "nightly_rate",
            },
            "visa_requirements": {
                "select": "*,visa_checklist_items(id,label,required)",
                "is_synthetic": "eq.true",
            },
            "transportation": {
                "select": "*,cities!inner(name)",
                "cities.name": "eq.Hyderabad",
                "is_synthetic": "eq.true",
                "order": "price",
            },
            "home_country_cost_estimates": {
                "select": "*,countries!inner(code),medical_specialties(name)",
                "countries.code": "eq.GB",
                "is_synthetic": "eq.true",
            },
        }
        docs, quotes, flights, hotels, visas, rides, home = await asyncio.gather(
            *(rest(client, t, f) for t, f in queries.items())
        )
        today = date.today().isoformat()
        trips = []
        hyd_docs = []
        for d in docs:
            if d["city"] != "Hyderabad" or not d["hospitals"]:
                continue
            slots = []
            for a in sorted(d.pop("appointment_slots"), key=lambda x: x["starts_at"]):
                when = a["starts_at"][:10]
                if a["status"] != "available" or when <= today:
                    continue
                slots.append(a)
                arrive = (date.fromisoformat(when) - timedelta(days=1)).isoformat()
                earliest = (date.fromisoformat(when) + timedelta(days=14)).isoformat()
                for f in flights:
                    if today < f["departure_date"] <= arrive and f["return_date"] >= earliest:
                        trips.append(
                            dict(
                                slot=a["id"],
                                date=when,
                                at=a["starts_at"],
                                doctor=d["id"],
                                flight=f["id"],
                            )
                        )
            d["slots"] = slots
            hyd_docs.append(d)
        hyd_hospital_ids = {d["hospital_id"] for d in hyd_docs}
        hyd_quotes = [q for q in quotes if q["hospital_id"] in hyd_hospital_ids]
        rooms = [
            dict(
                id=r["id"],
                hotel=h["name"],
                stars=h["stars"],
                km=h["distance_km"],
                category=r["name"],
                accessible=r["accessible"],
                rate=r["nightly_rate"],
                availability=r["hotel_availability"],
            )
            for h in hotels
            for r in h["hotel_room_categories"]
        ]
        data = dict(
            doctors=hyd_docs,
            quotes=hyd_quotes,
            flights=flights,
            rooms=rooms,
            visas=visas,
            rides=rides,
            home=home,
            trips=sorted(trips, key=lambda t: t["at"]),
        )
        cache.update(data=data, until=time.monotonic() + 120)
        return data


class Selection(BaseModel):
    doctor: UUID | None = None
    quote: UUID | None = None
    slot: UUID | None = None
    flight: UUID | None = None
    room: UUID | None = None
    nation: str = "United Kingdom"
    checks: list[UUID] = Field(default_factory=list, max_length=10)


def pick(rows, key):
    return next((r for r in rows if r["id"] == str(key)), None)


def plan(data, s: Selection):
    d = pick(data["doctors"], s.doctor)
    q = pick(data["quotes"], s.quote)
    f = pick(data["flights"], s.flight)
    room = pick(data["rooms"], s.room)
    t = next(
        (
            t
            for t in data["trips"]
            if t["doctor"] == str(s.doctor)
            and t["slot"] == str(s.slot)
            and t["flight"] == str(s.flight)
        ),
        None,
    )
    if not (d and q and f and room and t and d["hospital_id"] == q["hospital_id"]):
        raise HTTPException(
            422, "Choose a compatible doctor, quotation, appointment and flight"
        )
    if not any(
        a["units"] > 0
        and a["available_from"] <= f["departure_date"]
        and a["available_to"] >= f["return_date"]
        for a in room["availability"]
    ):
        raise HTTPException(409, "Room unavailable for these dates")
    nights = (
        date.fromisoformat(f["return_date"]) - date.fromisoformat(f["departure_date"])
    ).days
    items = q["quotation_items"]
    costs = {
        i["category"]: i["amount"] if i["inclusion_status"] == "included" else None
        for i in items
    }
    costs.setdefault("treatment", None)
    if not any(
        i["category"] == "consultation" and i["inclusion_status"] == "included"
        for i in items
    ):
        costs["consultation"] = d["consultation_fee"]
    costs.update(
        flights=Decimal(str(f["price"])) * 85,
        hotel=Decimal(str(room["rate"])) * nights,
        visa=None,
        transport=data["rides"][0]["price"] if data["rides"] else None,
        coordination=settings.agency_coordination_fee,
    )
    visa = next((v for v in data["visas"] if v["nationality"] == s.nation), None)
    if not visa:
        raise HTTPException(422, "Unknown nationality")
    pending = [i["label"] for i in visa["visa_checklist_items"] if UUID(i["id"]) not in s.checks]
    home = next(
        (h for h in data["home"] if h["medical_specialties"]["name"] == d["specialty"]),
        None,
    )
    dt = date.fromisoformat(t["date"])
    return dict(
        hospital=d["hospitals"]["name"],
        doctor=d["name"],
        specialty=d["specialty"],
        appointment=t["at"],
        departure=f["departure_date"],
        hotel=room["hotel"],
        room_category=room["category"],
        nights=nights,
        follow_up=str(dt + timedelta(days=13)),
        provisional_return=f["return_date"],
        pending=pending,
        costs=costs,
        total=sum(Decimal(str(x)) for x in costs.values() if x is not None),
        uk_gbp=home["amount"] if home else None,
    )


async def patient(client, request, response, create=False):
    token = request.cookies.get("arvia_demo")
    if not token and not create:
        raise HTTPException(401, "Open the workspace first")
    token = token or secrets.token_urlsafe(32)
    name = "Synthetic session " + hashlib.sha256(token.encode()).hexdigest()
    rows = await rest(
        client,
        "patient_profiles",
        {
            "full_name": "eq." + name,
            "is_synthetic": "eq.true",
            "auth_user_id": "is.null",
            "select": "id,patient_cases(id)",
        },
    )
    if not rows:
        if not create:
            raise HTTPException(401, "Session unavailable")
        profile = (
            await rest(
                client,
                "patient_profiles",
                body=dict(
                    full_name=name,
                    is_synthetic=True,
                    nationality="United Kingdom",
                    origin_city="London",
                ),
            )
        )[0]
        case = (
            await rest(
                client,
                "patient_cases",
                body=dict(
                    patient_id=profile["id"],
                    preferred_city="Hyderabad",
                    budget_amount=800000,
                ),
            )
        )[0]["id"]
        is_https = (
            request.headers.get("x-forwarded-proto", request.url.scheme)
            .split(",")[0]
            .strip()
            == "https"
        )
        response.set_cookie(
            "arvia_demo",
            token,
            httponly=True,
            samesite="strict",
            secure=is_https,
            path="/api/v1/demo",
        )
        return case
    return rows[0]["patient_cases"][0]["id"]


def _build_system_prompt(data: dict, selection: Selection | None, reports: list[dict]) -> str:
    doc_lines = []
    for d in data["doctors"][:10]:
        next_slots = ", ".join(s["starts_at"][:10] for s in d.get("slots", [])[:3]) or "none"
        doc_lines.append(
            f"- {d['name']} ({d['specialty']}) at {d['hospitals']['name']}, "
            f"consult INR {d['consultation_fee']}, next slots: {next_slots}"
        )
    quote_lines = []
    for q in data["quotes"][:8]:
        hosp = next((d["hospitals"]["name"] for d in data["doctors"] if d["hospital_id"] == q["hospital_id"]), q["hospital_id"][:8])
        inc = [f"{i['category']}=INR {i['amount']}" for i in q["quotation_items"] if i["inclusion_status"] == "included" and i["amount"] is not None]
        exc = [i["category"] for i in q["quotation_items"] if i["inclusion_status"] == "excluded"]
        unsp = [i["category"] for i in q["quotation_items"] if i["inclusion_status"] == "unspecified"]
        quote_lines.append(
            f"- {hosp} ({q['quote_version']}): included [{', '.join(inc[:4])}], "
            f"excluded [{', '.join(exc)}], unspecified [{', '.join(unsp)}]"
        )
    flight_lines = [
        f"- LHR→HYD {f['departure_date']} to {f['return_date']} (USD {f['price']} ≈ INR {int(float(f['price'])*85)})"
        for f in data["flights"][:6]
    ]
    room_lines = [
        f"- {r['hotel']} ({r['stars']}★, {r['km']} km, {r['category']}, "
        f"{'accessible' if r['accessible'] else 'standard'}, INR {r['rate']}/night)"
        for r in data["rooms"][:6]
    ]
    ride_lines = [f"- {r['mode']}: INR {r['price']}" for r in data["rides"][:4]]
    visa_lines = [
        f"- {v['nationality']}: {', '.join(i['label'] for i in v['visa_checklist_items'])}"
        for v in data["visas"][:5]
    ]
    plan_text = "No active plan selected yet."
    if selection:
        try:
            p = plan(data, selection)
            plan_text = (
                f"Active plan: {p['doctor']} ({p['specialty']}) at {p['hospital']}; "
                f"appointment {p['appointment'][:10]}; flight departs {p['departure']}, returns {p['provisional_return']}; "
                f"stay {p['hotel']} ({p['room_category']}, {p['nights']} nights); "
                f"known+estimated total INR {int(p['total'])}; "
                f"pending visa items ({len(p['pending'])}): {', '.join(p['pending']) or 'none'}."
            )
        except HTTPException:
            pass
    report_text = "No medical report uploaded in this session."
    if reports:
        latest = reports[0].get("summary", {})
        report_text = (
            f"Latest uploaded synthetic report summary: specialties={latest.get('potential_specialties')}, "
            f"conditions={latest.get('conditions')}, medications={latest.get('medications')}, "
            f"missing_info={latest.get('missing_information')}. Clinician review is required."
        )
    return (
        "You are Arvia AI, a warm, concise medical-travel concierge assistant for India. "
        "You are running in a synthetic demo workspace backed by Supabase demo data.\n"
        "RULES:\n"
        "- Always answer directly using ONLY the synthetic demo catalog below.\n"
        "- Never invent hospital names, prices, doctors, or dates not listed below.\n"
        "- Never diagnose conditions or prescribe treatments. Always note that clinician review is required for medical decisions.\n"
        "- Never assume unknown/excluded/unspecified costs are zero—explicitly mention them.\n"
        "- Keep responses concise, structured, and helpful (2–5 short sentences or a compact bullet list).\n"
        "- Mention that data and bookings are simulated/synthetic when relevant.\n\n"
        f"CURRENT PATIENT STATE:\n{plan_text}\n{report_text}\n\n"
        f"DOCTORS & HOSPITALS (Hyderabad, Synthetic):\n" + "\n".join(doc_lines) + "\n\n"
        f"HOSPITAL QUOTATIONS (Synthetic):\n" + "\n".join(quote_lines) + "\n\n"
        f"FLIGHTS (LHR→HYD, Synthetic):\n" + "\n".join(flight_lines) + "\n\n"
        f"STAYS (Hyderabad, Synthetic):\n" + "\n".join(room_lines) + "\n\n"
        f"LOCAL TRANSPORT (Hyderabad):\n" + "\n".join(ride_lines) + "\n\n"
        f"VISA CHECKLISTS:\n" + "\n".join(visa_lines) + "\n"
        f"Coordination fee: INR {int(settings.agency_coordination_fee)}. Home UK estimates are typically GBP 25,000 for comparison."
    )


@router.get("/workspace")
async def workspace(request: Request, response: Response):
    response.headers["Cache-Control"] = "no-store"
    async with httpx.AsyncClient(timeout=25) as c:
        data, case = await asyncio.gather(catalog(c), patient(c, request, response, True))
        chats, bookings, visa_reqs, handoffs, reports = await asyncio.gather(
            rest(
                c,
                "conversations",
                {
                    "case_id": "eq." + case,
                    "select": "id,created_at,messages(role,content,created_at)",
                    "order": "created_at.desc",
                    "messages.order": "created_at.asc",
                },
            ),
            rest(
                c,
                "simulated_bookings",
                {"case_id": "eq." + case, "order": "confirmed_at.desc"},
            ),
            rest(
                c,
                "visa_assistance_requests",
                {"case_id": "eq." + case, "order": "created_at.desc"},
            ),
            rest(
                c,
                "coordinator_handoffs",
                {"case_id": "eq." + case, "order": "created_at.desc"},
            ),
            rest(
                c,
                "medical_summaries",
                {"case_id": "eq." + case, "order": "created_at.desc"},
            ),
        )
        return dict(
            **data,
            chats=chats,
            bookings=bookings,
            visa_requests=visa_reqs,
            handoffs=handoffs,
            reports=reports,
        )


@router.post("/estimate")
async def estimate(s: Selection):
    async with httpx.AsyncClient(timeout=25) as c:
        return plan(await catalog(c), s)


class DemoChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=4000)
    conversation_id: UUID | None = None
    selection: Selection | None = None


@router.post("/chat")
async def demo_chat(body: DemoChatRequest, request: Request, response: Response):
    async with httpx.AsyncClient(timeout=30) as c:
        case, data = await asyncio.gather(patient(c, request, response, True), catalog(c))
        reports = await rest(
            c,
            "medical_summaries",
            {"case_id": "eq." + case, "select": "summary", "order": "created_at.desc", "limit": "1"},
        )
        conv_id = str(body.conversation_id) if body.conversation_id else None
        if conv_id:
            existing = await rest(
                c,
                "conversations",
                {"id": "eq." + conv_id, "case_id": "eq." + case, "select": "id"},
            )
            if not existing:
                conv_id = None
        if not conv_id:
            created = await rest(c, "conversations", body={"case_id": case})
            conv_id = created[0]["id"]
        await rest(
            c,
            "messages",
            body={"conversation_id": conv_id, "role": "user", "content": body.message},
        )
        rows = await rest(
            c,
            "messages",
            {
                "conversation_id": "eq." + conv_id,
                "select": "role,content",
                "order": "created_at.asc",
            },
        )
        history = [{"role": r["role"], "content": r["content"]} for r in rows[-16:]]
        sys_prompt = _build_system_prompt(data, body.selection, reports)
        provider = GeminiProvider()
        try:
            ai = await provider.complete(history, [], system_instruction=sys_prompt)
        except ProviderConfigurationError as e:
            raise HTTPException(503, str(e)) from None
        except RuntimeError as e:
            raise HTTPException(502, str(e)) from None
        reply = (ai.text or "").strip() or "I couldn't generate a response just now. Please try again."
        await rest(
            c,
            "messages",
            body={"conversation_id": conv_id, "role": "assistant", "content": reply},
        )
        try:
            usage = ai.usage if isinstance(ai.usage, dict) else {}
            await rest(
                c,
                "execution_runs",
                body={
                    "case_id": case,
                    "status": "completed",
                    "provider": "gemini",
                    "model": ai.model or settings.gemini_model,
                    "input_tokens": usage.get("promptTokenCount"),
                    "output_tokens": usage.get("candidatesTokenCount"),
                },
            )
        except Exception:
            pass
        return {
            "conversation_id": conv_id,
            "reply": reply,
            "suggested_page": _suggest_page(body.message, reply),
            "model": ai.model or settings.gemini_model,
        }


@router.post("/documents/analyze")
async def demo_analyze_document(
    request: Request,
    response: Response,
    file: UploadFile | None = File(default=None),
    text: str | None = Form(default=None),
):
    async with httpx.AsyncClient(timeout=25) as c:
        case = await patient(c, request, response, True)
        extracted_text = (text or "").strip()
        filename = "sample-report.txt"
        if file is not None:
            if file.content_type not in ALLOWED_TYPES:
                raise HTTPException(415, "Choose a PDF, PNG, JPEG or TXT file.")
            limit = settings.max_upload_size_mb * 1024 * 1024
            raw = await file.read(limit + 1)
            if not raw or len(raw) > limit:
                raise HTTPException(413, "File must be nonempty and up to 20 MB.")
            filename = file.filename or filename
            if file.content_type == "text/plain":
                extracted_text = raw.decode("utf-8", errors="ignore").strip()
            else:
                extracted_text = (
                    f"Uploaded synthetic file: {filename}\n"
                    "History: Cardiac evaluation report (binary preview).\n"
                    "Medication: pending clinician verification."
                )
        if not extracted_text:
            extracted_text = (
                "History: Hypertension and prior cardiac evaluation.\n"
                "Medication: Beta-blocker tablet (dose not specified).\n"
                "Notes: Cardiology consultation recommended."
            )
        summary = summarize_document(extracted_text).model_dump()
        summary["filename"] = filename
        saved = await rest(
            c,
            "medical_summaries",
            body={
                "case_id": case,
                "summary": summary,
                "clinician_review_required": True,
            },
        )
        return saved[0] if saved else {"summary": summary, "clinician_review_required": True}


class Action(Selection):
    action: Literal["appointment", "visa", "travel", "handoff"]
    confirmed: Literal[True]


@router.post("/confirm")
async def confirm(a: Action, request: Request, response: Response):
    async with httpx.AsyncClient(timeout=25) as c:
        case, data = await asyncio.gather(patient(c, request, response), catalog(c, True))
        summary = plan(data, a)
        if a.action == "visa":
            await rest(
                c,
                "visa_assistance_requests",
                body=dict(
                    case_id=case,
                    status="simulated",
                    readiness="pending" if summary["pending"] else "checklist_complete",
                ),
            )
        elif a.action == "handoff":
            reports = await rest(
                c,
                "medical_summaries",
                {"case_id": "eq." + case, "select": "summary"},
            )
            await rest(
                c,
                "coordinator_handoffs",
                body=dict(
                    case_id=case,
                    status="simulated",
                    approved_at=datetime.now().astimezone().isoformat(),
                    summary=json.loads(
                        json.dumps(
                            dict(**summary, selection=a.model_dump(mode="json"), reports=reports),
                            default=str,
                        )
                    ),
                ),
            )
        else:
            resources = (
                [("appointment", a.slot)]
                if a.action == "appointment"
                else [("flight", a.flight), ("hotel", a.room)]
            )
            await rest(
                c,
                "simulated_bookings",
                body=[
                    dict(
                        case_id=case,
                        resource_type=k,
                        resource_id=str(v),
                        confirmed_at=datetime.now().astimezone().isoformat(),
                        idempotency_key=f"{case}:{k}:{v}"
                        + (f":{a.flight}" if k == "hotel" else ""),
                    )
                    for k, v in resources
                ],
            )
        return {"status": "simulated", "action": a.action}
