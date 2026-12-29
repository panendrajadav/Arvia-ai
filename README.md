# Ariva AI

Synthetic medical-travel concierge backend prototype. FastAPI, deterministic cost/timeline services, a provider-independent hosted-LLM seam, and Supabase migration/RLS definitions are included. No real bookings, visa submissions, or production deployment are implemented.

## Run

```powershell
py -m pip install -r backend/requirements.txt
uvicorn backend.app.main:app --reload --port 8000
pytest -q
```

Copy `backend/.env.example` to the repository-root `.env` (outside `backend/`). The configured provider is Ollama Cloud (`https://ollama.com/api/chat`, model `glm-5.3-flash`). Gemini can be selected with `LLM_PROVIDER=gemini`, `GEMINI_API_KEY`, and `GEMINI_MODEL=gemini-3.5-flash-lite`. The backend starts without an API key; `/api/v1/chat` returns a clear 503 until the selected provider key is configured. OpenAPI is available at `/docs`.

## Limitations

Supabase migrations and `supabase/seed.sql` are applied to the configured synthetic development project. The local store remains a fallback for isolated tests; discovery and quotation/visa reads use Supabase when configured. Synthetic records must not be used for clinical or immigration decisions.

