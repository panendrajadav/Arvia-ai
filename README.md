## Problem Statement

International patients seeking affordable medical treatment abroad face a fragmented and complex journey. From understanding medical reports and finding suitable hospitals to comparing treatment quotations, obtaining visas, arranging flights and accommodation, patients must coordinate across multiple disconnected services. Hidden expenses, limited cost transparency, language barriers and unexpected appointment changes further increase financial uncertainty and stress.

## Proposed Solution

**Ariva AI** is an intelligent medical travel concierge that simplifies the entire medical tourism journey through a single conversational AI platform. It combines multilingual medical document intelligence, hospital and doctor discovery, quotation comparison, transparent cost estimation, visa assistance and personalized travel planning.

Powered by agentic AI, Ariva dynamically manages dependencies between medical appointments, flights, accommodation and recovery timelines, generating revised itineraries and cost estimates when plans change. With database-grounded recommendations and human coordinator support, Ariva aims to make international healthcare more accessible, transparent and coordinated while keeping clinical decisions in the hands of medical professionals.

**One conversation. Your entire medical journey.**

## Demo access

Use synthetic data only. Run `python -m uvicorn backend.app.main:app` and `npm --prefix frontend run dev`. Register at `/signup` and use `/login` for either role. Patient passwords are salted and hashed on the server. Patient signup does not verify email ownership. Sign in again after session expiry. Administrators continue using Supabase Auth.

Only a trusted project operator should grant administrator access. Verify the account owner's identity and insert their confirmed Supabase Auth UUID into `public.admins(user_id)` in the SQL editor. Use a dedicated account. Administrators see submitted journeys in the inbox after the patient selects **Send to admin**.

Run `python -m pytest -q` for regression checks. Set `ARVIA_LIVE=1` for `python -m pytest backend/tests/test_live.py -qs` only on the development project. It creates disposable users, calls Gemini and removes test data.
