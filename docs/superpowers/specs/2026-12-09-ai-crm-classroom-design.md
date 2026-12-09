# AI, CRM and classroom upgrades — plan (draft)

Status: **draft, waiting on open decisions (bottom of file)**. Date: 2026-12-09.

Fits the existing architecture: Bun + Hono + Prisma 7 API with ports/adapters (`src/core/ports.ts`, `container.ts`),
Next.js web (shadcn/radix), Flutter mobile, LiveKit for live classes, Socket.IO for realtime, S3 for files, AED/UAE.

---

## Build order (each phase ships on its own)

| # | Phase | Depends on | Rough size |
|---|-------|-----------|-----------|
| 1 | AI provider settings (admin) | — | S |
| 2 | AI core: ingestion, OCR, embeddings, retrieval, eval tests | 1 | L |
| 3 | AI assistant for students, teachers and staff | 2 | M–L |
| 4 | Live classroom upgrades (whiteboard, mute all, …) | — (can run in parallel with 1–3) | M |
| 5 | CRM omnichannel inbox (website, WhatsApp, Messenger, Instagram) | — (can run in parallel) | L |
| 6 | CRM AI agent (auto-reply, lead scoring, conversion) | 2 + 5 | M |

---

## 1. AI provider settings

**Goal:** an admin chooses providers and models and pastes API keys; everything AI in the app goes through one port.

- **Port** `LlmProvider` in `core/ports.ts`: `chat()`, `stream()`, `embed()`, `ocr()` (optional per provider), with `FakeLlmProvider` for tests and keyless dev (keeps the rule that the app runs without any third-party key).
- **Adapters** (all OpenAI-compatible where possible, so one HTTP client covers most):
  Vercel AI Gateway, OpenRouter, OpenCode (Zen), OpenAI, Anthropic, Google Gemini, plus a "custom OpenAI-compatible base URL" option (covers Groq, Together, DeepSeek, local Ollama, …).
- **Model `AiProviderCredential`**: provider, label, base URL, **encrypted key** (AES-256-GCM with `AI_KEYS_ENCRYPTION_KEY` env; only the last 4 chars are ever returned), status, last-tested-at.
- **Model `AiModelAssignment`**: which provider + model serves each **task**: `chat`, `assistant`, `crm_reply`, `embedding`, `ocr`, `grading`. A fallback model per task.
- **Admin screen** `admin/ai`: add a key → "Test connection" → pick a model per task from the provider's model list → monthly budget cap (AED) and per-user daily limits.
- **Usage ledger** `AiUsage` (tokens in/out, cost, task, user, org) → shown in admin reports; requests stop at the budget cap.
- Every key change goes to the existing `AuditLog` (key value never logged).

## 2. AI core ("real agent" capabilities)

**Ingestion pipeline** (background jobs; reuse the existing job/cron pattern):
1. Sources: course materials, lesson transcripts, uploaded PDFs/images, blog, FAQ/help, policies, admin-written knowledge articles.
2. **Convert to Markdown with [MarkItDown](https://github.com/microsoft/markitdown)** (see "Document conversion" below): PDF, Word, PowerPoint, Excel, images, HTML, EPUB → Markdown that keeps headings, lists and tables. Scanned pages and embedded images are read by a vision model (the `markitdown-ocr` plugin).
3. **Chunking** by Markdown headings (~500–800 tokens, overlap) with metadata: course, lesson, language (AR/EN), visibility (public / enrolled / staff-only).
4. **Embeddings** → stored in Postgres with **pgvector** (`KnowledgeChunk.embedding vector(N)`, HNSW index). No new database to run.
5. Re-index on content change; deletion removes chunks.

**Document conversion (MarkItDown sidecar):**
- MarkItDown is Python, the API is Bun, so it runs as a small **internal service** (`apps/converter`: FastAPI + `markitdown[all]` + `markitdown-ocr`, one Docker image, non-root, on the private network only). The API talks to it through a new `DocumentConverter` port: `MarkItDownConverter` (HTTP), `PlainTextConverter` (txt/md/html when no sidecar is configured) and `FakeDocumentConverter` for tests. Config: `CONVERTER_URL` + `CONVERTER_TOKEN`; unset = only plain-text sources are indexed, so the app still runs without it.
- **No provider keys in the sidecar.** MarkItDown's OCR needs an OpenAI-compatible client; we point it at an internal endpoint on our API (`POST /internal/llm/v1/chat/completions`, shared-token auth, not exposed publicly) that forwards to `AiGateway` with task `OCR`. So OCR uses the admin's chosen OCR model, with its backup, and counts toward the budget and the usage log like every other AI call.
- **Safe input:** the API sends the file bytes (from S3) rather than a URL, so the converter never fetches remote addresses (no SSRF). Size limit (e.g. 50 MB) and page limit per file, timeout per job, one retry, then the source is marked failed with the reason shown to the admin.
- **Optional higher accuracy:** MarkItDown can use Azure Document Intelligence (`prebuilt-layout`, good with Arabic and tables). Offered later as an admin toggle for the OCR task if vision-model quality on Arabic scans is not good enough.
- **Arabic risk:** text pulled straight from some Arabic PDFs comes out in the wrong order or with broken letter shapes. The eval set includes Arabic PDFs (digital and scanned); if a page's extracted text fails a simple Arabic sanity check, that page is re-run through vision OCR.

**Retrieval:** hybrid search (pgvector similarity + Postgres full-text, merged with reciprocal-rank fusion), filtered by **what the asking user may see** (enrollment, role, org). Answers carry citations (lesson / page links).

**Agent runtime** (moved to phase 3, with the assistant that uses it): tool-calling loop with a fixed, role-scoped tool set (e.g. `search_knowledge`, `get_my_schedule`, `get_my_progress`, `get_course_catalog`, `create_support_ticket`). Tools call existing services — never Prisma directly — so all permission checks stay in one place. Hard step limit, timeouts, logged traces.

**Test cases (evals):**
- Unit tests with `FakeLlmProvider` (deterministic) for chunking, retrieval filters, permission leaks, budget stops.
- A **golden eval set** (`apps/api/test/evals/*.json`: question, expected sources, must-include / must-not-include, language) run by `bun run eval` against the real configured model; scores retrieval hit-rate, citation correctness, refusal on out-of-scope / other students' data, Arabic answer quality.
- Admin "Playground" to try a question and see retrieved chunks + the trace.

## 3. AI assistant (student, teacher, staff)

One chat surface (web drawer + mobile screen), streamed answers, AR/EN, different tools per role:

| Role | What it does |
|------|-------------|
| Student | Ask about lessons (answers from course content with citations), explain/quiz me, summarise a lesson, "what's due / when is my next class", study plan from progress. No doing graded work for them (configurable). |
| Teacher | Draft quiz questions and assignments from their material, summarise a session's chat/Q&A, draft announcements, grading assistance with rubric (teacher approves), student-at-risk summary. |
| Staff/Admin | Answer ops questions from reports ("revenue this month", "who hasn't paid"), draft replies to support tickets, find a learner's history. Read-only tools by default. |

Conversation history stored (`AiThread`, `AiMessage`), feedback thumbs up/down feeding the eval set.

## 4. Live classroom upgrades (LiveKit)

Today: raised-hand queue and "give the floor" (`classroom-state.ts`, in memory), chat, stage.

Proposed for teachers:
- **Mute all / unmute requests**: server-side via LiveKit `RoomServiceClient.mutePublishedTrack` + `updateParticipant` permissions (students can't just unmute themselves); "lock mics" and "lock cameras" toggles; per-student mute/remove.
- **Whiteboard**: collaborative board synced over the existing Socket.IO room (or LiveKit data channel); pen, shapes, text, eraser, multiple pages, upload a PDF/slide as background, teacher-only or "let students draw", **snapshots saved as session materials** after class.
- **Screen share controls**, spotlight/pin a student, waiting room / admit.
- **Polls & quick quizzes** in class (reuse `Quiz` models), results live.
- **Breakout rooms** (separate LiveKit rooms per group, teacher can broadcast + pull everyone back).
- **Reactions**, timer, "focus" mode (hide chat).
- **Recording + AI** (after phase 2): transcript → summary, action items and auto-generated review quiz posted to the batch.
- Move classroom state to Redis if more than one API node.

## 5. CRM omnichannel inbox

- **Channels behind a port** `MessagingChannel` (send, verify webhook, parse inbound): Website chat widget (Socket.IO, ours), **WhatsApp Business Cloud API**, **Messenger** and **Instagram** (Meta Graph API, one Meta app, page/IG account connected by the admin).
- **Models:** `Contact` (merges a person across channels; links to `User` when they sign up), `CrmConversation` (channel, status open/pending/closed, assignee, tags), `CrmMessage` (direction, body, attachments, delivery status), `Lead`/pipeline stages (New → Contacted → Qualified → Trial/Demo → Enrolled → Lost), notes, tasks.
- **Inbox UI** (`admin/crm`): unified list with filters (channel, status, assignee, unread), conversation view with contact sidebar (courses viewed, orders, enrollments), canned replies, assignment & round-robin, SLA timers, internal notes.
- WhatsApp 24-hour window handled: outside it, only approved **templates** can be sent.
- Conversion tracking: lead source (UTM on website, ad referral on Meta), stage changes, and attribution to `Order`s → funnel report.

## 6. CRM AI agent

- Reads incoming message + contact context + knowledge base (course catalog, prices, schedules, FAQ) and **drafts or sends** replies, AR/EN, matching tone in `docs/VOICE.md`.
- Modes per channel: **off / suggest (human approves) / auto with handoff**. Hands off to a human on: pricing exceptions, refunds, complaints, low confidence, or when asked.
- Conversion tools: recommend a course/batch, share checkout link or coupon (within admin-set limits), book a demo/trial class, collect lead details, follow-up nudges (within the WhatsApp template rules).
- Lead scoring + "next best action" for the human team.
- Measured: response time, AI-handled %, handoff %, lead → enrolled rate, A/B on reply styles.
- Guardrails: never invent prices/dates (tools only), no promises outside policy, every AI-sent message marked and logged.

---

## Cross-cutting

- Arabic + English everywhere (dictionaries in `apps/web/src/lib/i18n`), RTL.
- Data privacy: PII sent to an AI provider only when the admin allows it; per-provider data region note; opt-out for students.
- Mobile (Flutter): assistant + live-class controls in phases 3–4; CRM inbox stays web-only at first.
- Tests follow the existing fakes pattern (`apps/api/test`).

## Decisions (2026-12-09)

| Topic | Decision | Consequence for the build |
|-------|----------|---------------------------|
| AI keys & billing | **Platform keys only** | One admin settings screen; global budget cap + per-user daily limits; no per-org keys. |
| OCR & vectors | **LLM provider (vision) + pgvector**; files converted with **MarkItDown** (added 2026-12-09) | Add `pgvector` extension migration. One new internal service (`apps/converter`, MarkItDown in Docker); its OCR calls go back through `AiGateway`, so it holds no keys. |
| CRM agent autonomy | **Auto-reply from day one** | Handoff rules, confidence threshold and a per-channel kill switch are required for launch, not later. Prices/dates/coupons only from tools. |
| Meta channels | **Meta Business, WhatsApp number, page and IG ready** | WhatsApp, Messenger and Instagram all in phase 5 (no website-only first step). Needs Meta app review for `pages_messaging`, `instagram_manage_messages`, `whatsapp_business_messaging`. |
| Student assistant | **Full help + acts for the user within their role** | No tutor-mode restriction. The agent can do anything the user could do in the app (enroll, reschedule, submit, message…). |
| Teacher/staff assistant | **Acts directly** | Publishes/sends on the user's behalf, every action in `AuditLog` marked `via: ai`. |
| Classroom v1 scope | **All of it**: raise hand (exists — keep), reactions/emojis, mute all + lock mics/cams, whiteboard, polls, breakouts, waiting room, recording + AI summary | Phase 4 grows to L; split into 4a (controls, reactions, mute/lock, waiting room), 4b (whiteboard, polls), 4c (breakouts, recording + AI summary). |
| Where to work | **New branch per phase from `main`** | The finance-audit merge on `feat/finance-audit` is left untouched. |

### Guardrails implied by "acts directly"

The agent runs every tool **as the signed-in user**, through the same services and permission checks the app uses, so it can never do more than the user could by hand. In addition:
- Actions that move money (paying, refunds, coupons above the CRM limit, payouts) or delete data show a one-tap confirm in the chat, even in "act directly" mode.
- Each AI action is audited with the prompt that caused it, and can be undone where the app supports undo.
- Per-role tool allow-lists are editable by the admin.
