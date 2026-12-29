import asyncio
import base64
import httpx
from .provider import ProviderConfigurationError, ProviderResponse, ToolCall
from ..config import get_settings


class GeminiProvider:
    def __init__(self, client_factory=httpx.AsyncClient):
        self.client_factory = client_factory

    def _url(self, model: str | None = None):
        s = get_settings()
        target = model or s.gemini_model
        return f"{s.gemini_base_url.rstrip('/')}/models/{target}:generateContent"

    @staticmethod
    def _model_candidates(primary: str) -> list[str]:
        fallbacks = [
            primary,
            "gemini-3.1-flash-lite",
            "gemini-2.5-flash-lite",
            "gemini-2.5-flash",
        ]
        seen: set[str] = set()
        out: list[str] = []
        for m in fallbacks:
            if m and m not in seen:
                seen.add(m)
                out.append(m)
        return out

    async def _post_with_fallback(
        self,
        payload: dict,
        cancel_event: asyncio.Event | None = None,
    ) -> ProviderResponse:
        s = get_settings()
        candidates = self._model_candidates(s.gemini_model)
        last_error = "Gemini provider unavailable"
        async with self.client_factory(timeout=s.llm_timeout_seconds) as c:
            for model_name in candidates:
                max_attempts = 2 if model_name == s.gemini_model else 1
                for attempt in range(max_attempts):
                    if cancel_event and cancel_event.is_set():
                        raise asyncio.CancelledError()
                    try:
                        r = await c.post(
                            self._url(model_name),
                            headers={"x-goog-api-key": s.gemini_api_key},
                            json=payload,
                        )
                    except (httpx.TimeoutException, httpx.TransportError) as exc:
                        last_error = f"Gemini network error ({model_name}): {type(exc).__name__}"
                        if attempt + 1 < max_attempts:
                            await asyncio.sleep(0.5)
                            continue
                        break
                    if r.status_code in {408, 429, 500, 502, 503, 504}:
                        last_error = f"Gemini transient provider error ({model_name}): {r.status_code}"
                        if attempt + 1 < max_attempts:
                            await asyncio.sleep(0.6)
                            continue
                        break
                    if r.status_code == 404:
                        last_error = f"Gemini model unavailable: {model_name}"
                        break
                    if r.status_code >= 400:
                        raise RuntimeError(f"Gemini provider error: HTTP {r.status_code}")
                    data=r.json()
                    result=self._parse(data)
                    result.content=(data.get("candidates") or [{}])[0].get("content")
                    result.endpoint_model=model_name
                    return result
        raise RuntimeError(last_error)

    @staticmethod
    def _parse(data):
        parts = (
            data.get("candidates", [{}])[0].get("content", {}).get("parts", [])
            if data.get("candidates")
            else []
        )
        text = ""
        calls = []
        for i, part in enumerate(parts):
            text += part.get("text", "")
            if "functionCall" in part:
                call = part["functionCall"]
                calls.append(
                    ToolCall(call.get("id") or f"gemini-call-{i}", call["name"], call.get("args", {}))
                )
        usage = data.get("usageMetadata", {})
        return ProviderResponse(text, calls, usage, data.get("modelVersion"))

    async def complete(
        self,
        messages,
        tools,
        cancel_event: asyncio.Event | None = None,
        system_instruction: str | None = None,
        max_output_tokens: int | None = None,
        response_mime_type: str | None = None,
        lookup=None,
    ):
        s = get_settings()
        if not s.gemini_api_key:
            raise ProviderConfigurationError(
                "Gemini provider is not configured; set GEMINI_API_KEY in the root .env"
            )
        contents = []
        for m in messages:
            role = "model" if m["role"] == "assistant" else "user"
            contents.append({"role": role, "parts": [{"text": m.get("content", "")}]})
        declarations = [t["function"] for t in tools if t.get("type") == "function"]
        gen_cfg = {"temperature": s.llm_temperature}
        if max_output_tokens is not None:
            gen_cfg["maxOutputTokens"] = max_output_tokens
        if response_mime_type:
            gen_cfg["responseMimeType"] = response_mime_type
        payload = {"contents": contents, "generationConfig": gen_cfg}
        if system_instruction:
            payload["systemInstruction"] = {"parts": [{"text": system_instruction}]}
        if lookup:
            first = await self._post_with_fallback({
                "contents":contents,
                "systemInstruction":{"parts":[{"text":"Select the most relevant synthetic medical travel catalog for the latest message. Read only."}]},
                "tools":[{"functionDeclarations":[{"name":"read_catalog","description":"Read available journey records","parameters":{"type":"object","properties":{"section":{"type":"string","enum":["doctors","travel","visa","quotation"]}},"required":["section"]}}]}],
                "toolConfig":{"functionCallingConfig":{"mode":"ANY"}}
            },cancel_event)
            if not 1<=len(first.tool_calls)<=4:
                raise RuntimeError("Gemini catalog lookup unavailable")
            parts=[]
            for call in first.tool_calls:
                if call.name!="read_catalog" or not isinstance(call.arguments,dict) or set(call.arguments)!={"section"} or call.arguments["section"] not in ("doctors","travel","visa","quotation"):
                    raise RuntimeError("Unexpected tool call")
                result=lookup(call.arguments["section"])
                part={"name":call.name,"response":{"records":result}}
                if not call.id.startswith("gemini-call-"): part["id"]=call.id
                parts.append({"functionResponse":part})
            contents.extend([first.content,{"role":"user","parts":parts}])
            final=await self._post_with_fallback(payload,cancel_event)
            for metric in ["promptTokenCount","candidatesTokenCount","totalTokenCount"]:
                final.usage[metric]=final.usage.get(metric,0)+first.usage.get(metric,0)
            final.lookups=[call.arguments["section"] for call in first.tool_calls]
            return final
        if declarations:
            payload["tools"] = [{"functionDeclarations": declarations}]
        if cancel_event and cancel_event.is_set():
            raise asyncio.CancelledError()
        return await self._post_with_fallback(payload, cancel_event)

    async def analyze_file(
        self,
        raw_bytes: bytes,
        mime_type: str,
        prompt: str,
        response_mime_type: str = "application/json",
    ) -> ProviderResponse:
        s = get_settings()
        if not s.gemini_api_key:
            raise ProviderConfigurationError(
                "Gemini provider is not configured; set GEMINI_API_KEY in the root .env"
            )
        encoded = base64.b64encode(raw_bytes).decode("ascii")
        payload = {
            "contents": [
                {
                    "role": "user",
                    "parts": [
                        {"text": prompt},
                        {"inlineData": {"mimeType": mime_type, "data": encoded}},
                    ],
                }
            ],
            "generationConfig": {
                "temperature": 0.1,
                "responseMimeType": response_mime_type,
                "maxOutputTokens": 600,
            },
        }
        return await self._post_with_fallback(payload)

    async def stream(
        self, messages, tools, cancel_event: asyncio.Event | None = None
    ):
        yield await self.complete(messages, tools, cancel_event)
