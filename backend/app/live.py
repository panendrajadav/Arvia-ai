"""Synthetic patient workspace & real-time conversational concierge backed by Supabase + Gemini."""
import asyncio
import hashlib
import json
import re
import secrets
import time
from datetime import date, timedelta, datetime
from decimal import Decimal
from uuid import UUID
from typing import Literal, Any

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
cache: dict[str, Any] = {}
lock = asyncio.Lock()

ALLOWED_TYPES = {"text/plain", "application/pdf", "image/png", "image/jpeg"}

ORIGIN_AIRPORT_MAP = {
    "united kingdom": "LHR",
    "uk": "LHR",
    "london": "LHR",
    "england": "LHR",
    "united states": "JFK",
    "us": "JFK",
    "usa": "JFK",
    "america": "JFK",
    "new york": "JFK",
    "united arab emirates": "DXB",
    "uae": "DXB",
    "dubai": "DXB",
    "germany": "FRA",
    "frankfurt": "FRA",
    "canada": "YYZ",
    "toronto": "YYZ",
}

COUNTRY_CODE_MAP = {
    "United Kingdom": "GB",
    "United States": "US",
    "United Arab Emirates": "AE",
    "Germany": "DE",
    "Canada": "CA",
}


def _normalize_country(raw: str | None) -> str | None:
    if not raw:
        return None
    low = raw.strip().lower()
    if any(k in low for k in ["uk", "united kingdom", "britain", "england", "london", "scotland", "wales"]):
        return "United Kingdom"
    if any(k in low for k in ["us", "usa", "united states", "america", "new york", "california", "texas"]):
        return "United States"
    if any(k in low for k in ["uae", "emirates", "dubai", "abu dhabi"]):
        return "United Arab Emirates"
    if any(k in low for k in ["germany", "deutschland", "frankfurt", "berlin", "munich"]):
        return "Germany"
    if any(k in low for k in ["canada", "toronto", "vancouver", "montreal"]):
        return "Canada"
    return raw.strip()


def _suggest_page(user_msg: str, reply_text: str) -> int:
    combined = f"{user_msg}\n{reply_text}".lower()
    patterns = [
        (1, r"report|upload|document|pdf|lab|scan|prescription"),
        (3, r"quote|quotation|package|inclusion|excluded|unspecified"),
        (4, r"appointment|slot|schedule|reschedul|book.*consult"),
        (5, r"visa|passport|invitation|checklist|immigration"),
        (6, r"flight|hotel|stay|room|airport|transport|travel|luxury"),
        (7, r"cost|budget|price|estimate|total|savings|gbp|inr|usd"),
        (8, r"journey|itinerary|coordinator|handoff|timeline"),
        (2, r"hospital|doctor|specialist|cardiol|neurol|orthop|oncol|gastro|heart|tumor"),
    ]
    for idx, pat in patterns:
        if re.search(pat, user_msg.lower()):
            return idx
    for idx, pat in patterns:
        if re.search(pat, combined):
            return idx
    return 0


def _extract_json(raw: str) -> dict[str, Any] | None:
    text = (raw or "").strip()
    if not text:
        return None
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.I | re.S).strip()
    try:
        obj = json.loads(text)
        return obj if isinstance(obj, dict) else None
    except Exception:
        match = re.search(r"\{.*\}", text, flags=re.S)
        if match:
            try:
                obj = json.loads(match.group(0))
                return obj if isinstance(obj, dict) else None
            except Exception:
                return None
    return None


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
                "destination": "eq.HYD",
                "is_synthetic": "eq.true",
                "order": "departure_date",
            },
            "hotels": {
                "select": "*,hotel_room_categories(*,hotel_availability(*))",
                "is_synthetic": "eq.true",
                "order": "nightly_rate",
            },
            "visa_requirements": {
                "select": "*,visa_checklist_items(id,label,required)",
                "is_synthetic": "eq.true",
            },
            "transportation": {
                "select": "*,cities(name)",
                "is_synthetic": "eq.true",
                "order": "price",
            },
            "home_country_cost_estimates": {
                "select": "*,countries(code,name),medical_specialties(name)",
                "is_synthetic": "eq.true",
            },
        }
        docs, quotes, all_flights, hotels, visas, rides, home = await asyncio.gather(
            *(rest(client, t, f) for t, f in queries.items())
        )
        today = date.today().isoformat()
        all_docs = []
        hyd_docs = []
        trips = []
        lhr_flights = [f for f in all_flights if f["origin"] == "LHR"]
        for d in docs:
            if not d.get("hospitals"):
                continue
            slots = [
                a
                for a in sorted(d.pop("appointment_slots"), key=lambda x: x["starts_at"])
                if a["status"] == "available" and a["starts_at"][:10] > today
            ]
            d["slots"] = slots
            all_docs.append(d)
            if d["city"] == "Hyderabad":
                hyd_docs.append(d)
                for a in slots:
                    when = a["starts_at"][:10]
                    arrive = (date.fromisoformat(when) - timedelta(days=1)).isoformat()
                    earliest = (date.fromisoformat(when) + timedelta(days=14)).isoformat()
                    for f in lhr_flights:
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
        all_rooms = [
            dict(
                id=r["id"],
                hotel=h["name"],
                city=h["city"],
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
        hyd_rooms = [r for r in all_rooms if r["city"] == "Hyderabad"]
        hyd_hospital_ids = {d["hospital_id"] for d in hyd_docs}
        hyd_quotes = [q for q in quotes if q["hospital_id"] in hyd_hospital_ids]
        hyd_rides = [r for r in rides if (r.get("cities") or {}).get("name") == "Hyderabad"]

        data = dict(
            doctors=hyd_docs,
            all_doctors=all_docs,
            quotes=hyd_quotes,
            all_quotes=quotes,
            flights=lhr_flights,
            all_flights=all_flights,
            rooms=hyd_rooms,
            all_rooms=all_rooms,
            visas=visas,
            rides=hyd_rides or rides[:3],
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
    nation: str | None = None
    nights: int | None = None
    checks: list[UUID] = Field(default_factory=list, max_length=10)


def pick(rows, key):
    if not key:
        return None
    return next((r for r in rows if r["id"] == str(key)), None)


def plan(data, s: Selection):
    d = pick(data["doctors"], s.doctor) or pick(data.get("all_doctors", []), s.doctor)
    q = pick(data["quotes"], s.quote) or pick(data.get("all_quotes", []), s.quote)
    f = pick(data["flights"], s.flight) or pick(data.get("all_flights", []), s.flight)
    room = pick(data["rooms"], s.room) or pick(data.get("all_rooms", []), s.room)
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
    nights = s.nights or (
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
    pending = (
        [i["label"] for i in visa["visa_checklist_items"] if UUID(i["id"]) not in s.checks]
        if visa
        else []
    )
    code = COUNTRY_CODE_MAP.get(s.nation or "", "GB")
    home = (
        next(
            (
                h
                for h in data["home"]
                if (h.get("countries") or {}).get("code") == code
                and (h.get("medical_specialties") or {}).get("name") == d["specialty"]
            ),
            None,
        )
        if s.nation
        else None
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
        follow_up=str(dt + timedelta(days=min(nights - 2, 13)) if nights > 3 else dt + timedelta(days=5)),
        provisional_return=f["return_date"],
        pending=pending,
        costs=costs,
        total=sum(Decimal(str(x)) for x in costs.values() if x is not None),
        uk_gbp=home["amount"] if home else None,
    )


def _build_quotation_card(
    data: dict,
    doctor: dict | None,
    quote: dict | None,
    flight: dict | None,
    room: dict | None,
    nights: int,
    nation: str,
) -> dict[str, Any]:
    rows: list[dict[str, Any]] = []
    known_total = Decimal("0")

    if quote:
        for item in quote.get("quotation_items", []):
            status = item.get("inclusion_status", "unspecified")
            amt = (
                Decimal(str(item["amount"]))
                if status == "included" and item.get("amount") is not None
                else None
            )
            if amt is not None:
                known_total += amt
            rows.append(
                {
                    "label": item.get("label")
                    or item.get("category", "").replace("_", " ").title(),
                    "category": item.get("category"),
                    "status": status,
                    "amount_inr": float(amt) if amt is not None else None,
                    "notes": "Hospital package" if status == "included" else "Confirm with hospital",
                }
            )
    elif doctor:
        fee = Decimal(str(doctor["consultation_fee"]))
        known_total += fee
        rows.append(
            {
                "label": "Doctor consultation",
                "category": "consultation",
                "status": "included",
                "amount_inr": float(fee),
                "notes": doctor["name"],
            }
        )

    if doctor and not any(r["category"] == "consultation" and r["status"] == "included" for r in rows):
        fee = Decimal(str(doctor["consultation_fee"]))
        known_total += fee
        rows.append(
            {
                "label": f"Consultation ({doctor['name']})",
                "category": "consultation",
                "status": "included",
                "amount_inr": float(fee),
                "notes": "Separate from package",
            }
        )

    if flight:
        f_inr = Decimal(str(flight["price"])) * 85
        known_total += f_inr
        rows.append(
            {
                "label": f"Round-trip Flight ({flight['origin']} → {flight['destination']})",
                "category": "flights",
                "status": "estimated",
                "amount_inr": float(f_inr),
                "notes": f"{flight['departure_date']} to {flight['return_date']}",
            }
        )
    else:
        rows.append(
            {
                "label": "International Flights",
                "category": "flights",
                "status": "unspecified",
                "amount_inr": None,
                "notes": "Select origin & dates",
            }
        )

    if room:
        r_inr = Decimal(str(room["rate"])) * nights
        known_total += r_inr
        rows.append(
            {
                "label": f"Stay · {room['hotel']} ({room['category']}, {nights} nights)",
                "category": "accommodation",
                "status": "estimated",
                "amount_inr": float(r_inr),
                "notes": f"₹{int(float(room['rate'])):,}/night · {room['stars']}★",
            }
        )
    else:
        rows.append(
            {
                "label": f"Accommodation ({nights} nights)",
                "category": "accommodation",
                "status": "unspecified",
                "amount_inr": None,
                "notes": "Choose stay comfort level",
            }
        )

    ride = data["rides"][0] if data["rides"] else None
    if ride:
        t_inr = Decimal(str(ride["price"]))
        known_total += t_inr
        rows.append(
            {
                "label": f"Airport Pickup & Local Transfer ({ride['mode'].replace('_', ' ').title()})",
                "category": "transport",
                "status": "estimated",
                "amount_inr": float(t_inr),
                "notes": "Estimated transfer",
            }
        )

    rows.append(
        {
            "label": "Meals & Recovery Nutrition",
            "category": "meals",
            "status": "unspecified",
            "amount_inr": None,
            "notes": "Hospital diet / hotel meal plan to confirm",
        }
    )
    nation_label = nation or "your country"
    rows.append(
        {
            "label": f"Medical Visa Fee ({nation_label})",
            "category": "visa",
            "status": "unspecified",
            "amount_inr": None,
            "notes": "Official embassy/e-visa fees vary",
        }
    )

    coord = Decimal(str(settings.agency_coordination_fee))
    known_total += coord
    rows.append(
        {
            "label": "Arvia Coordination & Concierge Fee",
            "category": "coordination",
            "status": "included",
            "amount_inr": float(coord),
            "notes": "Simulated agency fee",
        }
    )

    code = COUNTRY_CODE_MAP.get(nation or "", "")
    home_est = None
    if doctor and code:
        home_est = next(
            (
                h
                for h in data["home"]
                if (h.get("countries") or {}).get("code") == code
                and (h.get("medical_specialties") or {}).get("name") == doctor["specialty"]
            ),
            None,
        )
    home_inr = float(home_est["amount"]) * 110 if home_est else None

    return {
        "hospital": doctor["hospitals"]["name"] if doctor else "Selected Hospital",
        "doctor": doctor["name"] if doctor else None,
        "specialty": doctor["specialty"] if doctor else None,
        "quote_version": quote["quote_version"] if quote else "estimated",
        "nights": nights,
        "rows": rows,
        "total_inr": float(known_total),
        "home_country": nation or "your home country",
        "home_estimate_gbp": float(home_est["amount"]) if home_est else None,
        "home_estimate_inr": home_inr,
        "potential_savings_inr": max(0, home_inr - float(known_total)) if home_inr else None,
        "note": "Excluded & unspecified items are NOT counted as zero. Confirm exact charges with the hospital before real travel.",
    }


def _build_itinerary_card(
    doctor: dict | None,
    slot_date: str | None,
    room: dict | None,
    flight: dict | None,
    nights: int,
) -> dict[str, Any]:
    start_dt = date.fromisoformat(slot_date) if slot_date else date.today() + timedelta(days=20)
    arrive_dt = start_dt - timedelta(days=1)
    return_dt = arrive_dt + timedelta(days=nights)
    followup_dt = min(return_dt - timedelta(days=1), start_dt + timedelta(days=max(2, nights - 3)))
    return {
        "title": f"{nights}-Day Medical Journey Plan",
        "city": doctor["city"] if doctor else "Hyderabad",
        "events": [
            {
                "day": str(arrive_dt),
                "phase": "Arrival & Check-in",
                "detail": f"Airport pickup ({flight['origin'] if flight else 'Origin'} → HYD) · Check into {room['hotel'] if room else 'your selected hotel'} · Light recovery meal",
            },
            {
                "day": str(start_dt),
                "phase": "Specialist Consultation",
                "detail": f"{doctor['name'] if doctor else 'Assigned specialist'} at {doctor['hospitals']['name'] if doctor else 'Hospital'} · Review reports & confirm treatment plan",
            },
            {
                "day": str(start_dt + timedelta(days=1)),
                "phase": "Treatment & Diagnostics",
                "detail": "Pre-procedure tests, hospital admission (if advised by clinician), and prescribed medication schedule",
            },
            {
                "day": f"{start_dt + timedelta(days=2)} – {followup_dt - timedelta(days=1)}",
                "phase": "Recovery, Care & Meals",
                "detail": "Rest at hotel with clinician-approved soft/low-sodium meals and local pharmacy/medication support",
            },
            {
                "day": str(followup_dt),
                "phase": "Follow-up & Clearance",
                "detail": "Post-treatment review with your doctor and fitness-to-fly medical clearance",
            },
            {
                "day": str(return_dt),
                "phase": "Provisional Return",
                "detail": "Airport drop-off and flight home (subject to clinician clearance)",
            },
        ],
    }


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


def _build_concierge_prompt(
    data: dict,
    selection: Selection | None,
    reports: list[dict],
    bookings: list[dict],
    visa_reqs: list[dict],
    voice_mode: bool = False,
) -> str:
    # Summarize doctors grouped by specialty (compact so Gemini gets FULL visibility)
    by_spec: dict[str, list[str]] = {}
    for d in data.get("all_doctors", data["doctors"]):
        next_slot = d["slots"][0]["starts_at"][:10] if d.get("slots") else "TBD"
        by_spec.setdefault(d["specialty"], []).append(
            f"{d['name']} ({d['hospitals']['name']}, {d['city']}, ₹{int(float(d['consultation_fee']))}, next {next_slot})"
        )
    doc_section = "\n".join(
        f"- {spec}: " + "; ".join(items[:4]) for spec, items in by_spec.items()
    )

    # Active selection details
    sel_doctor = (
        pick(data.get("all_doctors", []), selection.doctor)
        if selection and selection.doctor
        else None
    )
    sel_room = (
        pick(data.get("all_rooms", []), selection.room)
        if selection and selection.room
        else None
    )
    sel_flight = (
        pick(data.get("all_flights", []), selection.flight)
        if selection and selection.flight
        else None
    )

    report_text = "No medical report uploaded yet."
    if reports:
        s = reports[0].get("summary", {})
        report_text = (
            f"Latest uploaded report ({s.get('filename', 'report')}): "
            f"specialties={s.get('potential_specialties')}, conditions={s.get('conditions')}, "
            f"medications={s.get('medications')}, summary={s.get('patient_friendly_summary', '')}. "
            "Always remind the user clinician review is required."
        )

    booking_text = (
        ", ".join(f"{b['resource_type']} (simulated)" for b in bookings)
        if bookings
        else "None yet"
    )
    visa_text = "Requested" if visa_reqs else "Not yet requested"

    hotel_summary = "\n".join(
        f"- {r['hotel']} ({r['city']}, {r['stars']}★, {r['category']}, ₹{int(float(r['rate']))}/night, {'accessible' if r['accessible'] else 'standard'})"
        for r in data["rooms"][:9]
    )

    voice_instruction = (
        "VOICE MODE IS ON: Make 'reply' extra crisp, warm, natural, and spoken (2–3 short sentences, no markdown, no bullets, pronounce rupees naturally). "
        "Still populate the structured JSON card fields so the user also sees the cards on screen!\n"
        if voice_mode
        else ""
    )

    origin_status = (
        selection.nation
        if selection and selection.nation
        else "UNKNOWN — NEVER assume UK or any country! Ask the user where they are traveling from before mentioning visas or flights."
    )
    return (
        "You are Arvia AI, a warm, intelligent, real-time medical-travel concierge guiding an international patient coming to India.\n"
        "Act like a real human concierge leading a natural conversation, ONE clear step at a time:\n"
        "JOURNEY FLOW (strictly follow what the user has actually told you!):\n"
        "1. Greet warmly or analyze their medical issue / uploaded report (PDF/image/TXT). NEVER diagnose or prescribe — clearly note clinician review is required.\n"
        "2. When they mention a condition/symptom/report for the first time (e.g., heart pain/tumor/stent -> Cardiology), "
        "set `show_cards` to `[\"doctors\"]` and `doctor_specialty` to the matching specialty. In `reply`, recommend ONE standout doctor from the catalog and briefly explain why.\n"
        "3. CRITICAL — DO NOT REPEAT DOCTOR LISTS: Once a doctor is selected, viewed, or booked, DO NOT include `\"doctors\"` in `show_cards` again unless the user explicitly asks to see other doctors or change specialists! If the user asks specifically about ONE recommended doctor, keep `\"doctors\"` focused on that single doctor only.\n"
        "4. CRITICAL — NEVER MENTION `flights` or `hotels` cards unless you actually include them in `show_cards`!\n"
        "4. CRITICAL — NEVER ASSUME THE USER'S COUNTRY: If Origin country is UNKNOWN, NEVER mention UK, United Kingdom, London, US, or any country! "
        "Instead, when moving to travel or visa steps, naturally ask: 'Which country are you traveling from so I can check your medical visa checklist and flights?'\n"
        "5. Once they share their country:\n"
        "   - If it is one of our supported countries (United Kingdom, United States, United Arab Emirates, Germany, Canada), set `origin_country` and include `\"visa\"` in `show_cards`.\n"
        "   - If it is NOT in our supported list, kindly explain we don't have that country's visa checklist in our demo database yet, recommend checking official embassy guidelines, and offer general coordinator support.\n"
        "6. When they pick a doctor, ask: 'Shall I book your simulated appointment with <Doctor Name>?' "
        "ONLY when they explicitly confirm, set `action_to_execute` to `{\"type\": \"book_appointment\", \"doctor_name\": \"...\", \"confirmed_by_user\": true}`.\n"
        "7. After booking the appointment, ask if they'd like to plan their stay (how many days and budget/mid/luxury 5-star preference). Include `\"hotels\"` in `show_cards` only when discussing stays.\n"
        "8. After stay, cover flights (ONLY if origin country is known!), airport pickup, recovery meals/food preferences, and medication coordination.\n"
        "9. When asked for cost/quote/summary/total/itinerary, include `\"quotation\"` and `\"itinerary\"` in `show_cards` and explain what IS included vs excluded/unspecified (never treat unknown costs as zero!).\n"
        "10. Whenever they confirm travel booking, visa assistance, or coordinator handoff, trigger the matching `action_to_execute`.\n\n"
        "STRICT RULES:\n"
        "- Only reference facts the user ACTUALLY told you or that exist in the catalog below. Never invent names, prices, or the user's nationality.\n"
        "- Keep `reply` concise, warm, natural, and end with ONE clear question for the next step.\n"
        "- Always return VALID JSON matching the exact schema below.\n"
        f"{voice_instruction}\n"
        "JSON OUTPUT SCHEMA:\n"
        "{\n"
        '  "reply": "string (friendly conversational reply)",\n'
        '  "show_cards": ["doctors" | "visa" | "hotels" | "flights" | "quotation" | "itinerary"],\n'
        '  "doctor_specialty": "Cardiology" | "Neurology" | "Orthopaedics" | "Oncology" | "Gastroenterology" | null,\n'
        '  "doctor_city": "Hyderabad" | "Bengaluru" | "Delhi" | "Chennai" | "Mumbai" | null,\n'
        '  "recommended_doctor_name": "exact name from catalog or null",\n'
        '  "origin_country": "exact country user stated, or null if not stated",\n'
        '  "hotel_tier": "budget" | "mid" | "luxury" | null,\n'
        '  "nights": integer or null,\n'
        '  "action_to_execute": null OR {\n'
        '    "type": "book_appointment" | "book_travel" | "request_visa" | "coordinator_handoff",\n'
        '    "doctor_name": "optional exact doctor name",\n'
        '    "confirmed_by_user": true\n'
        "  },\n"
        '  "quick_replies": ["2 to 4 short clickable next-step replies"]\n'
        "}\n\n"
        f"CURRENT SESSION STATE:\n"
        f"- Selected doctor: {sel_doctor['name'] + ' at ' + sel_doctor['hospitals']['name'] if sel_doctor else 'None'}\n"
        f"- Origin country: {origin_status}\n"
        f"- Planned nights: {selection.nights if selection and selection.nights else 7}\n"
        f"- Selected hotel: {sel_room['hotel'] + ' (' + sel_room['category'] + ')' if sel_room else 'None'}\n"
        f"- Selected flight: {sel_flight['origin'] + '->' + sel_flight['destination'] + ' ' + sel_flight['departure_date'] if sel_flight else 'None'}\n"
        f"- Existing simulated bookings: {booking_text}\n"
        f"- Visa request status: {visa_text}\n"
        f"- {report_text}\n\n"
        f"SUPABASE DOCTORS BY SPECIALTY (ALL INDIA, SYNTHETIC):\n{doc_section}\n\n"
        f"SUPABASE HYDERABAD STAYS (SYNTHETIC):\n{hotel_summary}\n\n"
        f"VISA COUNTRIES SUPPORTED IN DB: United Kingdom, United States, United Arab Emirates, Germany, Canada.\n"
        f"FLIGHT ORIGINS TO HYD: LHR (UK), JFK (US), DXB (UAE), FRA (Germany), YYZ (Canada).\n"
        f"LOCAL TRANSPORT (Hyderabad): airport transfer, taxi, accessible van (₹800–₹1,550).\n"
        f"AGENCY COORDINATION FEE: ₹{int(settings.agency_coordination_fee):,}."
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
            **{k: v for k, v in data.items() if not k.startswith("all_")},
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
    voice_mode: bool = False


@router.post("/chat")
async def demo_chat(body: DemoChatRequest, request: Request, response: Response):
    async with httpx.AsyncClient(timeout=35) as c:
        case, data = await asyncio.gather(patient(c, request, response, True), catalog(c))
        conv_id = str(body.conversation_id) if body.conversation_id else None

        async def _resolve_conv():
            if conv_id:
                existing = await rest(
                    c,
                    "conversations",
                    {"id": "eq." + conv_id, "case_id": "eq." + case, "select": "id"},
                )
                if existing:
                    return conv_id
            created = await rest(c, "conversations", body={"case_id": case})
            return created[0]["id"]

        reports, bookings, visa_reqs, resolved_conv = await asyncio.gather(
            rest(
                c,
                "medical_summaries",
                {"case_id": "eq." + case, "select": "summary", "order": "created_at.desc", "limit": "1"},
            ),
            rest(
                c,
                "simulated_bookings",
                {"case_id": "eq." + case, "select": "id,resource_type,resource_id,status,confirmed_at"},
            ),
            rest(
                c,
                "visa_assistance_requests",
                {"case_id": "eq." + case, "select": "id,status,readiness"},
            ),
            _resolve_conv(),
        )
        conv_id = resolved_conv

        _, rows = await asyncio.gather(
            rest(
                c,
                "messages",
                body={"conversation_id": conv_id, "role": "user", "content": body.message},
            ),
            rest(
                c,
                "messages",
                {
                    "conversation_id": "eq." + conv_id,
                    "select": "role,content",
                    "order": "created_at.asc",
                },
            ),
        )
        history = [{"role": r["role"], "content": r["content"]} for r in rows[-16:]]
        if not history or history[-1].get("content") != body.message:
            history.append({"role": "user", "content": body.message})

        sys_prompt = _build_concierge_prompt(
            data, body.selection, reports, bookings, visa_reqs, voice_mode=body.voice_mode
        )
        provider = GeminiProvider()
        try:
            ai = await provider.complete(
                history,
                [],
                system_instruction=sys_prompt,
                max_output_tokens=420 if body.voice_mode else 750,
                response_mime_type="application/json",
            )
        except ProviderConfigurationError as e:
            raise HTTPException(503, str(e)) from None
        except RuntimeError as e:
            raise HTTPException(502, str(e)) from None

        parsed = _extract_json(ai.text or "") or {}
        reply = (
            str(parsed.get("reply") or "").strip()
            or (ai.text or "").strip()
            or "I’m here to help plan your medical journey to India. Could you tell me a bit more about what treatment you’re looking for?"
        )
        show_cards = parsed.get("show_cards") if isinstance(parsed.get("show_cards"), list) else []
        quick_replies = [
            str(q) for q in (parsed.get("quick_replies") or [])[:4] if isinstance(q, str) and q.strip()
        ]

        # Resolve updated selection from Gemini + deterministic country fallback from user message
        sel = body.selection.model_copy() if body.selection else Selection()
        norm_country = _normalize_country(parsed.get("origin_country"))
        if not norm_country:
            m_low = body.message.lower()
            for needle, canonical in [
                ("united kingdom", "United Kingdom"),
                (" uk ", "United Kingdom"),
                ("london", "United Kingdom"),
                ("england", "United Kingdom"),
                ("canada", "Canada"),
                ("toronto", "Canada"),
                ("united states", "United States"),
                (" usa", "United States"),
                ("new york", "United States"),
                ("germany", "Germany"),
                ("frankfurt", "Germany"),
                ("united arab emirates", "United Arab Emirates"),
                (" uae", "United Arab Emirates"),
                ("dubai", "United Arab Emirates"),
            ]:
                if needle in f" {m_low} ":
                    norm_country = canonical
                    break
        if norm_country:
            sel.nation = norm_country
        if isinstance(parsed.get("nights"), int) and 1 <= parsed["nights"] <= 90:
            sel.nights = parsed["nights"]
        nights = sel.nights or 7

        all_docs = data.get("all_doctors", data["doctors"])
        all_quotes = data.get("all_quotes", data["quotes"])
        all_rooms = data.get("all_rooms", data["rooms"])
        all_flights = data.get("all_flights", data["flights"])

        # Match recommended doctor if named
        rec_name = (parsed.get("recommended_doctor_name") or "").strip()
        if rec_name:
            matched_doc = next(
                (d for d in all_docs if d["name"].lower() == rec_name.lower()),
                None,
            )
            if matched_doc:
                sel.doctor = UUID(matched_doc["id"])
                q = next((x for x in all_quotes if x["hospital_id"] == matched_doc["hospital_id"]), None)
                if q:
                    sel.quote = UUID(q["id"])
                if matched_doc.get("slots"):
                    sel.slot = UUID(matched_doc["slots"][0]["id"])

        active_doctor = pick(all_docs, sel.doctor) if sel.doctor else None
        active_quote = pick(all_quotes, sel.quote) if sel.quote else None
        active_room = pick(all_rooms, sel.room) if sel.room else None
        active_flight = pick(all_flights, sel.flight) if sel.flight else None

        # Execute real Supabase action if explicitly confirmed by user
        confirmations: list[dict[str, Any]] = []
        action_obj = parsed.get("action_to_execute")
        if isinstance(action_obj, dict) and action_obj.get("confirmed_by_user") is True:
            atype = action_obj.get("type")
            if atype == "book_appointment":
                doc_name = action_obj.get("doctor_name") or ""
                doc_for_book = (
                    next((d for d in all_docs if d["name"].lower() == doc_name.lower()), None)
                    or active_doctor
                    or data["doctors"][0]
                )
                slot_obj = doc_for_book["slots"][0] if doc_for_book.get("slots") else None
                if slot_obj:
                    sel.doctor = UUID(doc_for_book["id"])
                    sel.slot = UUID(slot_obj["id"])
                    active_doctor = doc_for_book
                    q_match = next((x for x in all_quotes if x["hospital_id"] == doc_for_book["hospital_id"]), None)
                    if q_match:
                        sel.quote = UUID(q_match["id"])
                        active_quote = q_match
                    idem = f"{case}:appointment:{slot_obj['id']}"
                    try:
                        await rest(
                            c,
                            "simulated_bookings",
                            body={
                                "case_id": case,
                                "resource_type": "appointment",
                                "resource_id": slot_obj["id"],
                                "confirmed_at": datetime.now().astimezone().isoformat(),
                                "idempotency_key": idem,
                            },
                        )
                    except HTTPException as exc:
                        if exc.status_code != 409:
                            raise
                    confirmations.append(
                        {
                            "type": "appointment",
                            "title": "Simulated Appointment Booked",
                            "detail": f"{doc_for_book['name']} · {doc_for_book['hospitals']['name']} ({doc_for_book['city']})",
                            "date": slot_obj["starts_at"][:16].replace("T", " ") + " UTC",
                            "status": "simulated",
                        }
                    )
            elif atype == "request_visa" and sel.nation:
                await rest(
                    c,
                    "visa_assistance_requests",
                    body={
                        "case_id": case,
                        "status": "simulated",
                        "readiness": "pending",
                    },
                )
                confirmations.append(
                    {
                        "type": "visa",
                        "title": "Visa Assistance Request Saved",
                        "detail": f"Medical visa checklist opened for {sel.nation}",
                        "status": "simulated",
                    }
                )
            elif atype == "book_travel":
                origin_code = ORIGIN_AIRPORT_MAP.get((sel.nation or "").lower(), "LHR")
                f_obj = active_flight or next((f for f in all_flights if f["origin"] == origin_code), all_flights[0])
                r_obj = active_room or data["rooms"][0]
                sel.flight = UUID(f_obj["id"])
                sel.room = UUID(r_obj["id"])
                active_flight = f_obj
                active_room = r_obj
                try:
                    await rest(
                        c,
                        "simulated_bookings",
                        body=[
                            {
                                "case_id": case,
                                "resource_type": "flight",
                                "resource_id": f_obj["id"],
                                "confirmed_at": datetime.now().astimezone().isoformat(),
                                "idempotency_key": f"{case}:flight:{f_obj['id']}",
                            },
                            {
                                "case_id": case,
                                "resource_type": "hotel",
                                "resource_id": r_obj["id"],
                                "confirmed_at": datetime.now().astimezone().isoformat(),
                                "idempotency_key": f"{case}:hotel:{r_obj['id']}:{f_obj['id']}",
                            },
                        ],
                    )
                except HTTPException as exc:
                    if exc.status_code != 409:
                        raise
                confirmations.append(
                    {
                        "type": "travel",
                        "title": "Simulated Flight & Stay Reserved",
                        "detail": f"{f_obj['origin']}→{f_obj['destination']} + {r_obj['hotel']} ({nights} nights)",
                        "status": "simulated",
                    }
                )
            elif atype == "coordinator_handoff":
                q_card = _build_quotation_card(data, active_doctor, active_quote, active_flight, active_room, nights, sel.nation)
                await rest(
                    c,
                    "coordinator_handoffs",
                    body={
                        "case_id": case,
                        "status": "simulated",
                        "approved_at": datetime.now().astimezone().isoformat(),
                        "summary": {"quotation": q_card, "selection": sel.model_dump(mode="json")},
                    },
                )
                confirmations.append(
                    {
                        "type": "handoff",
                        "title": "Coordinator Handoff Simulated",
                        "detail": "Your complete synthetic journey summary has been shared.",
                        "status": "simulated",
                    }
                )

        # Build rich inline cards from REAL Supabase records with smart anti-repetition guardrails
        cards: dict[str, Any] = {}
        msg_low = body.message.lower()
        wants_other_docs = any(
            k in msg_low
            for k in ["other doctor", "another doctor", "more doctor", "change doctor", "different doctor", "compare doctor", "all doctor"]
        )
        appt_just_booked = any(x["type"] == "appointment" for x in confirmations)
        appt_already_booked = any(b.get("resource_type") == "appointment" for b in bookings)
        visa_just_saved = any(x["type"] == "visa" for x in confirmations)

        if (
            "doctors" in show_cards
            and not appt_just_booked
            and (wants_other_docs or not appt_already_booked)
        ):
            # If user asked specifically about one doctor (by name or "about him/her/it"), show ONLY that doctor card!
            doc_tokens = (
                [tok for tok in active_doctor["name"].lower().replace("dr.", "").split() if len(tok) >= 3]
                if active_doctor
                else []
            )
            viewing_single = (
                bool(active_doctor)
                and not wants_other_docs
                and (
                    active_doctor["name"].lower() in msg_low
                    or any(tok in msg_low for tok in doc_tokens)
                    or any(
                        p in msg_low
                        for p in [
                            "about this doctor",
                            "about the doctor",
                            "about him",
                            "about her",
                            "recommended doctor",
                            "top doctor",
                            "top pick",
                            "her details",
                            "his details",
                            "tell me more",
                            "know about",
                            "view doctor",
                        ]
                    )
                )
            )
            if viewing_single and active_doctor:
                candidates = [active_doctor]
            else:
                spec_filter = parsed.get("doctor_specialty")
                city_filter = parsed.get("doctor_city")
                candidates = [
                    d
                    for d in all_docs
                    if (not spec_filter or d["specialty"].lower() == spec_filter.lower())
                    and (not city_filter or d["city"].lower() == city_filter.lower())
                ]
                if not candidates and spec_filter:
                    candidates = [d for d in all_docs if d["specialty"].lower() == spec_filter.lower()]
                if not candidates:
                    candidates = data["doctors"][:4]
            cards["doctors"] = [
                {
                    "id": d["id"],
                    "hospital_id": d["hospital_id"],
                    "name": d["name"],
                    "specialty": d["specialty"],
                    "city": d["city"],
                    "hospital": d["hospitals"]["name"],
                    "facilities": d["hospitals"].get("facilities") or [],
                    "consultation_fee": float(d["consultation_fee"]),
                    "next_slot": d["slots"][0]["starts_at"][:10] if d.get("slots") else None,
                    "slot_id": d["slots"][0]["id"] if d.get("slots") else None,
                    "quote_id": next((q["id"] for q in all_quotes if q["hospital_id"] == d["hospital_id"]), None),
                    "recommended": bool(rec_name and d["name"].lower() == rec_name.lower()),
                }
                for d in candidates[:4]
            ]

        # NEVER show a visa checklist unless the user has actually told us their country AND it's supported!
        if "visa" in show_cards and sel.nation and not visa_just_saved:
            visa_obj = next(
                (v for v in data["visas"] if v["nationality"].lower() == sel.nation.lower()),
                None,
            )
            if visa_obj:
                cards["visa"] = {
                    "nationality": visa_obj["nationality"],
                    "visa_type": visa_obj["visa_type"],
                    "disclaimer": visa_obj["disclaimer"],
                    "items": visa_obj["visa_checklist_items"],
                }

        if "hotels" in show_cards:
            tier = (parsed.get("hotel_tier") or "").lower()
            target_city = active_doctor["city"] if active_doctor else "Hyderabad"
            pool = [r for r in all_rooms if r["city"].lower() == target_city.lower()] or data["rooms"]
            # Deduplicate by hotel name so users always see DIFFERENT hotels & prices!
            def _pick_distinct(rows: list[dict], limit: int = 4) -> list[dict]:
                seen_hotels: set[str] = set()
                out: list[dict] = []
                for r in rows:
                    if r["hotel"] in seen_hotels:
                        continue
                    seen_hotels.add(r["hotel"])
                    out.append(r)
                    if len(out) >= limit:
                        break
                if len(out) < limit:
                    for r in rows:
                        if r not in out:
                            out.append(r)
                            if len(out) >= limit:
                                break
                return out

            if tier == "luxury":
                filtered = _pick_distinct(sorted([r for r in pool if r["stars"] >= 5] or pool, key=lambda x: -float(x["rate"])), 4)
            elif tier == "budget":
                filtered = _pick_distinct(sorted([r for r in pool if r["stars"] <= 3] or pool, key=lambda x: float(x["rate"])), 4)
            elif tier == "mid":
                filtered = _pick_distinct(sorted([r for r in pool if r["stars"] == 4] or pool, key=lambda x: float(x["rate"])), 4)
            else:
                # Show a real mix across star tiers: 3★ budget, 4★ mid-range, 5★ luxury!
                mixed: list[dict] = []
                seen: set[str] = set()
                for star_target in [3, 4, 5]:
                    group = sorted([r for r in pool if r["stars"] == star_target], key=lambda x: float(x["rate"]))
                    for g in group:
                        if g["hotel"] not in seen:
                            mixed.append(g)
                            seen.add(g["hotel"])
                            break
                # Add one more distinct option (e.g. second 4★ or 5★ accessible)
                for g in sorted(pool, key=lambda x: float(x["rate"])):
                    if g["hotel"] not in seen and len(mixed) < 4:
                        mixed.append(g)
                        seen.add(g["hotel"])
                filtered = mixed or _pick_distinct(pool, 4)

            cards["hotels"] = [
                {
                    "id": r["id"],
                    "hotel": r["hotel"],
                    "city": r["city"],
                    "stars": r["stars"],
                    "km": float(r["km"]),
                    "category": r["category"],
                    "accessible": r["accessible"],
                    "nightly_rate": float(r["rate"]),
                    "nights": nights,
                    "total_inr": float(r["rate"]) * nights,
                }
                for r in filtered[:4]
            ]

        if "flights" in show_cards and sel.nation:
            origin_code = ORIGIN_AIRPORT_MAP.get(sel.nation.lower(), "")
            if origin_code:
                f_pool = [f for f in all_flights if f["origin"] == origin_code]
                if f_pool:
                    cards["flights"] = [
                        {
                            "id": f["id"],
                            "origin": f["origin"],
                            "destination": f["destination"],
                            "departure_date": f["departure_date"],
                            "return_date": f["return_date"],
                            "price_usd": float(f["price"]),
                            "price_inr": float(f["price"]) * 85,
                        }
                        for f in f_pool[:4]
                    ]

        if "quotation" in show_cards:
            q_doc = active_doctor or data["doctors"][0]
            q_quote = active_quote or next((q for q in all_quotes if q["hospital_id"] == q_doc["hospital_id"]), None)
            origin_code = ORIGIN_AIRPORT_MAP.get((sel.nation or "").lower(), "")
            q_flight = active_flight or (next((f for f in all_flights if f["origin"] == origin_code), None) if origin_code else None)
            q_room = active_room or data["rooms"][0]
            cards["quotation"] = _build_quotation_card(data, q_doc, q_quote, q_flight, q_room, nights, sel.nation or "")

        if "itinerary" in show_cards:
            i_doc = active_doctor or data["doctors"][0]
            origin_code = ORIGIN_AIRPORT_MAP.get((sel.nation or "").lower(), "")
            i_flight = active_flight or (next((f for f in all_flights if f["origin"] == origin_code), None) if origin_code else None)
            slot_date = i_doc["slots"][0]["starts_at"][:10] if i_doc.get("slots") else None
            cards["itinerary"] = _build_itinerary_card(i_doc, slot_date, active_room or data["rooms"][0], i_flight, nights)

        if confirmations:
            cards["confirmations"] = confirmations

        # Save assistant reply & execution log in parallel
        async def _log_run():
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

        await asyncio.gather(
            rest(
                c,
                "messages",
                body={"conversation_id": conv_id, "role": "assistant", "content": reply},
            ),
            _log_run(),
        )

        return {
            "conversation_id": conv_id,
            "reply": reply,
            "suggested_page": _suggest_page(body.message, reply),
            "model": ai.model or settings.gemini_model,
            "cards": cards,
            "quick_replies": quick_replies,
            "selection": sel.model_dump(mode="json"),
        }


@router.post("/documents/analyze")
async def demo_analyze_document(
    request: Request,
    response: Response,
    file: UploadFile | None = File(default=None),
    text: str | None = Form(default=None),
):
    async with httpx.AsyncClient(timeout=35) as c:
        case = await patient(c, request, response, True)
        filename = "sample-report.txt"
        summary: dict[str, Any] | None = None

        if file is not None:
            if file.content_type not in ALLOWED_TYPES:
                raise HTTPException(415, "Choose a PDF, PNG, JPEG or TXT file.")
            limit = settings.max_upload_size_mb * 1024 * 1024
            raw = await file.read(limit + 1)
            if not raw or len(raw) > limit:
                raise HTTPException(413, "File must be nonempty and up to 20 MB.")
            filename = file.filename or filename

            # Use Gemini multimodal to ACTUALLY read uploaded PDF / image / TXT reports!
            prompt = (
                "You are a careful medical-travel intake assistant reading a patient's uploaded synthetic report.\n"
                "Extract facts accurately without diagnosing. Always note clinician review is required.\n"
                "Return valid JSON with keys:\n"
                '{"patient_friendly_summary": "2 concise sentences summarizing what the report shows", '
                '"conditions": ["list of documented conditions"], '
                '"medications": ["list of medications/doses if present"], '
                '"procedures": ["prior procedures if any"], '
                '"test_results": ["key test findings if any"], '
                '"potential_specialties": ["matching specialties e.g. Cardiology, Neurology, Orthopaedics, Oncology, Gastroenterology"], '
                '"missing_information": ["missing details clinicians will need"], '
                '"uncertainty_notes": ["notes on what needs clinical confirmation"]}'
            )
            try:
                if file.content_type == "text/plain":
                    decoded = raw.decode("utf-8", errors="ignore").strip()
                    ai = await GeminiProvider().complete(
                        [{"role": "user", "content": f"{prompt}\n\nREPORT TEXT:\n{decoded[:8000]}"}],
                        [],
                        response_mime_type="application/json",
                    )
                    summary = _extract_json(ai.text or "")
                else:
                    ai = await GeminiProvider().analyze_file(raw, file.content_type, prompt)
                    summary = _extract_json(ai.text or "")
            except Exception:
                summary = None

            if not summary:
                fallback_text = (
                    raw.decode("utf-8", errors="ignore").strip()
                    if file.content_type == "text/plain"
                    else f"Uploaded file: {filename}\nHistory: Medical evaluation report pending clinician review."
                )
                summary = summarize_document(fallback_text).model_dump()
        else:
            extracted_text = (text or "").strip() or (
                "History: Hypertension and prior cardiac evaluation.\n"
                "Medication: Beta-blocker tablet (dose not specified).\n"
                "Notes: Cardiology consultation recommended."
            )
            summary = summarize_document(extracted_text).model_dump()

        summary["filename"] = filename
        summary["clinician_review_required"] = True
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
        if a.action == "visa":
            await rest(
                c,
                "visa_assistance_requests",
                body=dict(case_id=case, status="simulated", readiness="pending"),
            )
            return {"status": "simulated", "action": "visa"}
        if a.action == "appointment" and a.slot:
            await rest(
                c,
                "simulated_bookings",
                body={
                    "case_id": case,
                    "resource_type": "appointment",
                    "resource_id": str(a.slot),
                    "confirmed_at": datetime.now().astimezone().isoformat(),
                    "idempotency_key": f"{case}:appointment:{a.slot}",
                },
            )
            return {"status": "simulated", "action": "appointment"}
        summary = plan(data, a)
        if a.action == "handoff":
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
            resources = [("flight", a.flight), ("hotel", a.room)]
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
