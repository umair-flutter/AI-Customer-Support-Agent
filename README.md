# AI Customer Support Agent

A multi-tenant AI chat widget that answers customers 24/7 from each client's own documents, cites its sources, says "I don't know" when unsure, and hands the chat to a human (Slack/email alert plus **live reply from the dashboard**).

```
customer website ──<script>──▶ widget.js (Preact, 14 KB gz, Shadow DOM)
                                   │  SSE streaming
                                   ▼
                     FastAPI backend ──▶ OpenAI / Claude
                       │      │
                       │      └──▶ Slack · SMTP email · Zapier webhook · Shopify
                       ▼
          Supabase Postgres + pgvector (hybrid search, RLS)
                       ▲
          Next.js 14 dashboard (Supabase Auth)
```

## Features

### MVP (from the spec)
- Upload **PDF, DOCX, TXT, MD, HTML** or a **website URL**. Text is split into ~800-token chunks with 100 overlap, embedded and stored in pgvector.
- **One `<script>` tag** embed with a floating bubble, streaming replies and a full-screen layout on mobile.
- Answers **only from the client's docs**, with numbered **source links** (PDF links jump to the page). It says it's not sure when the docs don't cover the question.
- **"Talk to a human"** button, plus automatic handoff when confidence is low or the customer asks for a person. Sends **Slack** and **email** alerts with the transcript.
- **Admin dashboard** with conversations, transcripts, unanswered questions, a document manager, and good/bad answer marking.

### Pro add-ons (all included)
- **Multi-language.** Replies in the customer's language, and the widget UI is translated (EN/ES/FR/DE/AR with RTL).
- **Shopify order lookup.** Shows order status and tracking. An order is revealed only when the customer gives **both** the order number and the matching email.
- **Lead capture.** Off, ask for an email on handoff, or require name + email before chatting. Leads page with CSV export.
- **Analytics.** Resolution rate, handoff rate, CSAT, top questions, daily chart, response time and token usage.
- **Custom branding per client.** Colour, logo, name, welcome message, suggested questions, left/right position and a "Powered by" toggle.

### Added beyond the spec: what a paying client will need
| Area | Feature |
|---|---|
| Human handoff | **Live agent replies.** Agents type in the dashboard and the reply appears in the customer's widget within ~3 s. Hand back to the AI, resolve, optionally email the reply. Browser notification and sidebar badge when a chat is waiting. |
| Learning loop | **Knowledge gaps.** Every unanswered or "bad" answer shows up with an answer box. Saving it adds a Q&A to the knowledge base so the bot answers correctly next time. |
| Answer quality | **Hybrid retrieval** (vector + keyword, Reciprocal Rank Fusion), **follow-up question rewriting** ("what about for shoes?"), document title included in every chunk, and a **retrieval tester** that shows which passages the bot would read. |
| Cost control | **Per-client monthly AI message quota.** When it's used up, chats go to humans instead of the AI. Per-client token/usage tracking for billing. |
| Abuse protection | **Domain allow-list** (others can't embed your client's bot and spend credits), per-session and per-IP **rate limits**, message length caps, prompt-injection hardening. |
| Security | **SSRF protection** on URL ingestion (blocks internal/cloud-metadata IPs on every redirect), tenant checks on every query plus **Postgres RLS**, rotatable public widget key, CSV-injection-safe exports, audit log. |
| Privacy / GDPR | **PII redaction** (card numbers, IBANs, SSNs) before storage and before the LLM sees the text. Configurable **data retention**, one-click conversation deletion. |
| Operations | **Business hours** ("we're offline, we'll email you"), website pages **auto re-synced daily** (re-embedded only if they changed), re-index button, "send test alert" button. |
| Team & agencies | Workspaces per client with a switcher, roles (**owner / admin / agent**), email invites, platform-admin mode for agencies. |
| Integrations | Generic **webhook** (Zapier / Make / n8n / CRM) for handoff and lead events. Claude **or** OpenAI as the chat model. |
| Widget UX | Conversation survives page reloads, unread badge, typing indicator, 👍/👎 per answer, end-of-chat rating, "new conversation", keyboard/ARIA support, `window.SupportWidget.open()` JS API. |

## Project structure

```
backend/                FastAPI
  app/main.py           app, CORS, /ingest alias, /health
  app/routers/widget.py public: /chat (SSE), config, polling, handoff, lead, feedback, /files
  app/routers/admin.py  dashboard API (tenant-scoped)
  app/rag.py            hybrid retrieval + grounded prompt + citations
  app/ingest/           extract → chunk → embed pipeline, safe crawler
  app/llm.py            OpenAI / Anthropic streaming + embeddings
  app/auth.py           Supabase JWT (HS256 or JWKS) + membership check
  app/security.py       SSRF guard, rate limiter, PII redaction, origin check
  app/notify.py         Slack / email / webhook alerts
  app/shopify.py        order lookup
  app/jobs.py           retention + nightly website re-sync
  tests/                unit tests + tenant-isolation integration test
widget/                 Preact widget → dist/widget.js (copied to dashboard/public)
dashboard/              Next.js 14 + Tailwind admin
supabase/migrations/    SQL schema (+ RLS)
demo/                   fake coffee store + sample docs for the Loom demo
docker-compose.yml      local Postgres+pgvector + API
docker-compose.prod.yml VPS: API + Caddy (auto HTTPS)
```

## Local setup (≈10 minutes)

**Prerequisites:** Docker Desktop, Node 20+, an OpenAI API key (embeddings always use OpenAI; chat can be Claude).

```powershell
copy .env.example .env
```
Edit `.env` and set `OPENAI_API_KEY`. For local testing without Supabase, also set `DEV_AUTH_BYPASS_EMAIL=you@example.com`.

```powershell
docker compose up -d --build
```
This starts Postgres (the schema loads automatically) and the API at http://localhost:8000 (docs at `/docs`).

```powershell
cd widget; npm install; npm run build
```
Builds `widget.js` and copies it into `dashboard/public/`.

```powershell
cd dashboard; copy .env.example .env.local; npm install; npm run dev
```
For a no-Supabase local run, set `NEXT_PUBLIC_DEV_AUTH_BYPASS=1` in `.env.local`. Then open http://localhost:3000.

Then in the dashboard:
1. Create a workspace and upload the three files in `demo/docs/`.
2. Open **Install & test**. The live widget opens in the corner, so ask "Do you ship to Canada?".
3. Copy your `pk_…` key into `demo/index.html` and open it to see the widget on the fake store.

### With Supabase (real auth)
1. Create a Supabase project, open the SQL editor and run `supabase/migrations/001_init.sql`. **Do not** run `docker/postgres/00_auth_stub.sql`.
2. Set `DATABASE_URL` to the Supabase connection string (session pooler) and set `SUPABASE_URL`. Set `SUPABASE_JWT_SECRET` if your project still uses the legacy HS256 secret; new asymmetric keys are verified automatically via JWKS.
3. In the dashboard `.env.local`, set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and set `NEXT_PUBLIC_DEV_AUTH_BYPASS=0`.
4. Supabase → Authentication → URL configuration: add your dashboard URL as the Site URL and as a redirect URL.

## Running tests

```powershell
cd backend; pip install -r requirements-dev.txt; pytest
```
To also run the **"Client A can never see Client B's data"** integration test, start the DB with `docker compose up -d db` first:
```powershell
$env:TEST_DATABASE_URL="postgresql://postgres:postgres@localhost:5432/support"; pytest
```

## Deploy

**Backend (VPS with Docker).** Point `api.yourdomain.com` at the server, then set `API_DOMAIN`, the Supabase `DATABASE_URL`, `ENVIRONMENT=production`, `PUBLIC_API_URL=https://api.yourdomain.com`, `DASHBOARD_URL` and `CORS_DASHBOARD_ORIGINS` in `.env`:
```powershell
docker compose -f docker-compose.prod.yml up -d --build
```
Caddy gets the HTTPS certificate automatically and doesn't buffer the streamed (SSE) replies.

**Dashboard plus widget (Vercel).** Push the repo to GitHub and import it in Vercel. Set **Root Directory = `dashboard`** and leave the build settings alone: `dashboard/vercel.json` already builds the widget first and serves it at `/widget.js`. Keep "Include files outside the root directory" enabled (the default). Add the `NEXT_PUBLIC_*` env vars, with `NEXT_PUBLIC_WIDGET_URL=https://your-dashboard.vercel.app/widget.js` and `NEXT_PUBLIC_DEV_AUTH_BYPASS=0`.

> Vercel hosts only the dashboard and widget. The FastAPI backend needs a long-running server (streamed replies, background indexing, uploaded files, nightly jobs), so deploy it to a VPS with `docker-compose.prod.yml`, or to Railway/Render/Fly.io using `backend/Dockerfile`.

Client embed code:
```html
<script src="https://your-dashboard.vercel.app/widget.js" data-client-id="pk_xxx" data-api-url="https://api.yourdomain.com" async></script>
```

## Testing checklist (from the spec)
- [ ] **Answers correctly from uploaded docs.** Upload `demo/docs/*` and ask "how long do refunds take?". Expect "5–7 business days [1]" with a source link.
- [ ] **Refuses questions outside the docs.** Ask "what's the capital of France?". Expect "not sure" and a handoff.
- [ ] **Client A can never see Client B's data.** Run `tests/test_tenant_isolation.py`. Every query is filtered by `client_id`, and RLS adds a second layer.
- [ ] **Handoff alert arrives in under 10 seconds.** Alerts fire right away in the background. Use *Settings → Handoff → Save & send a test alert*.
- [ ] **Widget works on mobile.** Below 480 px it goes full-screen, uses 16 px inputs (no iOS zoom) and `100dvh`.

## Pricing guide
$500–2,000 setup plus $100–400/month. Use the **monthly message limit** (`clients.monthly_message_limit`) to match each plan, and the usage card on the Overview page for AI cost reporting.
