"""Authenticated Gemini audio relay. Only read-only demo catalog tools are exposed."""
import asyncio
import json
import os
import re
import httpx
from fastapi import APIRouter, WebSocket, WebSocketDisconnect, HTTPException
from websockets.asyncio.client import connect
from .accounts import identity
from .config import get_settings
from .live import catalog

router = APIRouter()
MODEL = "gemini-2.5-flash-native-audio-preview-12-2025"

VOICE_INSTRUCTIONS = """You are Arvia, a warm conversational assistant. Start with a simple
hello and ask how the person is doing. For greetings and casual conversation, respond
casually and briefly. Never assume a location, nationality, symptoms, diagnosis, or
travel plans. Do not mention visas, bookings, doctors, costs or travel in response to
a greeting. When the user describes a health concern, acknowledge it and ask a relevant
clarifying question. Offer specialist support when appropriate. Discuss travel, visas,
costs and booking only when the user expresses interest in care or asks about those steps.
Ask for their departure country before checking visa requirements. Never infer it.
Use search_care_catalog for factual recommendations and costs only when requested or
relevant to the user's stated health concern. All data is synthetic. Do not diagnose or
book. Ask for clinician review and explicit confirmation in the app for requests."""

# Catalog access requires an expressed health concern or a specific service request.
CARE_INTENT = re.compile(
    r"\b(pain|ache|fever|symptom|symptoms|cough|sick|ill|diagnos\w*|condition|"
    r"heart|headache|diabetes|tumou?r|cancer|doctor|specialist|hospital|treatment|"
    r"visa|flight|travel|hotel|quotation|cost|appointment|medical|health concern)\b|"
    r"दर्द|बुखार|डॉक्टर|अस्पताल|నొప్పి|డాక్టర్|dolor|médico|dolores|ألم|طبيب",
    re.IGNORECASE,
)


@router.websocket("/api/v1/voice/live")
async def voice_socket(ws: WebSocket):
    origin = ws.headers.get("origin", "")
    allowed = os.getenv("ARVIA_VOICE_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",")
    if origin not in allowed:
        await ws.close(code=1008)
        return
    settings = get_settings()
    try:
        async with httpx.AsyncClient(timeout=20) as client:
            account = await identity(client, ws.cookies.get("arvia_access"))
        if account["role"] != "client" or not settings.gemini_api_key:
            raise HTTPException(403)
    except HTTPException:
        await ws.close(code=1008)
        return
    await ws.accept()
    url = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent"
    declarations = [{
        "name": "search_care_catalog",
        "description": "Read synthetic Ariva demo data for specialists, hospitals, quotes, travel or visas.",
        "parameters": {"type": "OBJECT", "properties": {
            "category": {"type": "STRING", "enum": ["doctors", "hospitals", "quotes", "travel", "visas"]},
            "query": {"type": "STRING", "description": "Optional specialty, city or country filter"}
        }, "required": ["category"]}
    }]
    try:
        async with connect(url, additional_headers={"x-goog-api-key": settings.gemini_api_key}, max_size=8*1024*1024) as upstream:
            await upstream.send(json.dumps({"setup": {
                "model": "models/" + os.getenv("GEMINI_LIVE_MODEL", MODEL),
                "generationConfig": {"responseModalities": ["AUDIO"]},
                "inputAudioTranscription": {}, "outputAudioTranscription": {},
                "systemInstruction": {"parts": [{"text": VOICE_INSTRUCTIONS}]},
                "tools": [{"functionDeclarations": declarations}]
            }}))

            async def incoming():
                while True:
                    raw = await ws.receive_text()
                    if len(raw) > 100000:
                        break
                    msg = json.loads(raw)
                    if "realtimeInput" in msg:
                        audio = msg["realtimeInput"].get("audio", {})
                        if audio.get("mimeType") == "audio/pcm;rate=16000" and isinstance(audio.get("data"), str):
                            await upstream.send(json.dumps({"realtimeInput": {"audio": audio}}))
                    elif "clientContent" in msg:
                        text = str(msg["clientContent"])[:300]
                        if text == "start":
                            await upstream.send(json.dumps({"clientContent": {"turns": [{"role": "user", "parts": [{"text": "Briefly greet me."}]}], "turnComplete": True}}))

            async def outgoing():
                conversation = None
                spoken = []
                care_context = ""
                async with httpx.AsyncClient(timeout=25) as client:
                    async for raw in upstream:
                        message = json.loads(raw)
                        content = message.get("serverContent", {})
                        for field, role in (("inputTranscription", "user"), ("outputTranscription", "assistant")):
                            if text := content.get(field, {}).get("text"):
                                if role == "user":
                                    care_context = (care_context + text)[-4000:]
                                if spoken and spoken[-1][0] == role:
                                    spoken[-1][1] += text
                                else:
                                    spoken.append([role, text])
                        if content.get("turnComplete") and spoken:
                            from .live import rest
                            if not conversation:
                                conversation = (await rest(client, "conversations", body={"case_id": account["case"]}))[0]["id"]
                            for role, text in spoken:
                                if text.strip():
                                    await rest(client, "messages", body={"conversation_id": conversation, "role": role, "content": text[:8000]})
                            spoken.clear()
                        if "toolCall" in message:
                            responses = []
                            for call in message["toolCall"].get("functionCalls", []):
                                args = call.get("args", {})
                                category = args.get("category")
                                result = []
                                if call.get("name") == "search_care_catalog" and CARE_INTENT.search(care_context) and category in ("doctors","hospitals","quotes","travel","visas"):
                                    data = await catalog(client)
                                    if category == "hospitals":
                                        rows = list({d["hospitals"]["id"]: d["hospitals"] for d in data["all_doctors"]}.values())
                                    elif category == "travel":
                                        rows = data["flights"]
                                    else:
                                        rows = data.get({"doctors": "all_doctors", "quotes": "all_quotes", "visas": "visas"}.get(category, ""), [])
                                    query = str(args.get("query", "")).lower()[:80]
                                    result = [r for r in rows if not query or query in json.dumps(r, default=str).lower()][:8]
                                responses.append({"id": call.get("id"), "name": call.get("name"), "response": {"result": result}})
                            await upstream.send(json.dumps({"toolResponse": {"functionResponses": responses}}, default=str))
                        else:
                            await ws.send_text(raw.decode() if isinstance(raw, bytes) else raw)

            tasks = [asyncio.create_task(incoming()), asyncio.create_task(outgoing())]
            done, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for task in pending:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
    except (Exception, WebSocketDisconnect):
        try:
            await ws.send_json({"error": "Live voice is unavailable. Check microphone permissions and Gemini configuration."})
        except Exception:
            pass
    finally:
        try:
            await ws.close()
        except RuntimeError:
            pass
