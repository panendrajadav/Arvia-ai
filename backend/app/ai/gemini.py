import asyncio
import json
import httpx
from .provider import ProviderConfigurationError, ProviderResponse, ToolCall
from ..config import get_settings

class GeminiProvider:
    def __init__(self, client_factory=httpx.AsyncClient): self.client_factory=client_factory
    def _url(self):
        s=get_settings(); return f"{s.gemini_base_url.rstrip('/')}/models/{s.gemini_model}:generateContent"
    @staticmethod
    def _parse(data):
        parts=data.get('candidates',[{}])[0].get('content',{}).get('parts',[]) if data.get('candidates') else []
        text=''; calls=[]
        for i,part in enumerate(parts):
            text += part.get('text','')
            if 'functionCall' in part:
                call=part['functionCall']; calls.append(ToolCall(f"gemini-call-{i}",call['name'],call.get('args',{})))
        usage=data.get('usageMetadata',{})
        return ProviderResponse(text,calls,usage,data.get('modelVersion'))
    async def complete(self, messages, tools, cancel_event: asyncio.Event | None = None, system_instruction: str | None = None):
        s=get_settings()
        if not s.gemini_api_key: raise ProviderConfigurationError('Gemini provider is not configured; set GEMINI_API_KEY in the root .env')
        contents=[]
        for m in messages:
            role='model' if m['role']=='assistant' else 'user'
            contents.append({'role':role,'parts':[{'text':m.get('content','')} ]})
        declarations=[t['function'] for t in tools if t.get('type')=='function']
        payload={'contents':contents,'generationConfig':{'temperature':s.llm_temperature}}
        if system_instruction:
            payload['systemInstruction']={'parts':[{'text':system_instruction}]}
        if declarations: payload['tools']=[{'functionDeclarations':declarations}]
        if cancel_event and cancel_event.is_set(): raise asyncio.CancelledError()
        async with self.client_factory(timeout=s.llm_timeout_seconds) as c:
            r=await c.post(self._url(),params={'key':s.gemini_api_key},json=payload)
            if r.status_code in {408,429,500,502,503,504}: raise RuntimeError(f'Gemini transient provider error: {r.status_code}')
            if r.status_code >= 400: raise RuntimeError(f'Gemini provider error: HTTP {r.status_code}')
            return self._parse(r.json())
    async def stream(self, messages, tools, cancel_event: asyncio.Event | None = None):
        # The REST adapter keeps streaming available through the shared interface; Gemini tool turns use complete().
        yield await self.complete(messages,tools,cancel_event)
