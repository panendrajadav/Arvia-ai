import asyncio
import json
import httpx
from dataclasses import dataclass
from ..config import get_settings
class ProviderConfigurationError(RuntimeError): pass
@dataclass
class ToolCall:
    id: str
    name: str
    arguments: dict
@dataclass
class ProviderResponse: text: str; tool_calls: list[ToolCall]; usage: dict; model: str | None = None
class HostedLLMProvider:
    def __init__(self, client_factory=httpx.AsyncClient): self.client_factory = client_factory
    def _url(self):
        base = get_settings().llm_base_url.rstrip("/")
        return base if base.endswith("/api/chat") else base + "/api/chat"
    @staticmethod
    def _parse(data):
        message = data.get("message", {})
        calls=[]
        for index, call in enumerate(message.get("tool_calls") or []):
            fn=call.get("function", call); args=fn.get("arguments", {})
            if isinstance(args, str): args=json.loads(args)
            calls.append(ToolCall(call.get("id", f"call-{index}"), fn["name"], args))
        return ProviderResponse(message.get("content") or "", calls, data.get("prompt_eval_count", 0)+data.get("eval_count", 0), data.get("model"))
    async def complete(self, messages, tools, cancel_event: asyncio.Event | None = None):
        s=get_settings()
        if not s.llm_api_key: raise ProviderConfigurationError("LLM provider is not configured; set LLM_API_KEY in .env")
        payload={"model":s.llm_model,"messages":messages,"tools":tools,"stream":False,"options":{"temperature":s.llm_temperature}}
        last=None
        for attempt in range(s.llm_max_retries+1):
            if cancel_event and cancel_event.is_set(): raise asyncio.CancelledError()
            try:
                async with self.client_factory(timeout=s.llm_timeout_seconds) as c:
                    r=await c.post(self._url(),json=payload,headers={"Authorization":f"Bearer {s.llm_api_key}"}); r.raise_for_status(); return self._parse(r.json())
            except (httpx.TimeoutException, httpx.TransportError, httpx.HTTPStatusError) as exc:
                last=exc
                if isinstance(exc,httpx.HTTPStatusError) and exc.response.status_code not in {408,429,500,502,503,504}:
                    raise RuntimeError(f"LLM provider returned non-retryable HTTP {exc.response.status_code}") from exc
                if attempt < s.llm_max_retries: await asyncio.sleep(min(2**attempt,4))
        raise RuntimeError(f"LLM provider request failed after {s.llm_max_retries+1} attempts") from last
    async def stream(self, messages, tools, cancel_event: asyncio.Event | None = None):
        s=get_settings()
        if not s.llm_api_key: raise ProviderConfigurationError("LLM provider is not configured; set LLM_API_KEY in .env")
        payload={"model":s.llm_model,"messages":messages,"tools":tools,"stream":True,"options":{"temperature":s.llm_temperature}}
        async with self.client_factory(timeout=s.llm_timeout_seconds) as c:
            async with c.stream("POST",self._url(),json=payload,headers={"Authorization":f"Bearer {s.llm_api_key}"}) as r:
                r.raise_for_status()
                async for line in r.aiter_lines():
                    if cancel_event and cancel_event.is_set(): raise asyncio.CancelledError()
                    if line: yield self._parse(json.loads(line))
