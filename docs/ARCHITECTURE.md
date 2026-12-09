# Azza — architecture & conventions

Live cohort courses: **Course → Batch (own schedule) → Session (one LiveKit room)**.
Roles: `STUDENT`, `TEACHER`, `ADMIN`. Languages: English + Arabic (RTL). Money: **AED only** in the backend.

```
apps/api      Bun + Hono + Prisma 7 (pg adapter) + better-auth + zod + Socket.IO + nodemailer + firebase-admin + LiveKit + Stripe
apps/web      Next.js (App Router) — student, teacher, admin areas
apps/mobile   Flutter — one app, a different navigation tree per role after login
packages/shared  zod request schemas, enums, money helpers, socket event names (used by api + web)
docs/         this file + API.md
```

Design source of truth: the "Live Courses Platform" design canvas (boards are `.dc.html` files under
`/private/tmp/claude-501/-Users-moteznsr-dev-projects-new-Azza-/c761e8f8-e143-4b88-bdd7-6c9359d70f28/scratchpad/canvas/project/`).
Theme tokens are in `Main.dc.html` and `Components.dc.html`.

## SOLID in this codebase

| Principle | How it shows up |
|---|---|
| **S**ingle responsibility | Each module = `*.repository.ts` (persistence) · `*.service.ts` (business rules) · `*.routes.ts` (HTTP only: validate → call service → JSON). Pure logic (e.g. `ScheduleGenerator`, `EarningsCalculator`, `PriceCalculator`) lives in its own class with no I/O. Email bodies (`email-templates.ts`) are separate from delivery (`Mailer`). |
| **O**pen/closed | Payment methods are strategies behind `CheckoutStrategy` (`StripeCheckout`, `BankTransferCheckout`); a new method is a new class registered in the container, not an `if` in the service. Notification channels (`EmailChannel`, `PushChannel`, `RealtimeChannel`) are composed by `NotificationService`. |
| **L**iskov | Every adapter is substitutable: `FakePaymentGateway`/`StripePaymentGateway`, `ConsoleMailer`/`NodemailerMailer`, `DisabledVideoProvider`/`LiveKitVideoProvider`, `LogPushNotifier`/`FirebasePushNotifier`. The app runs fully without any third-party key. |
| **I**nterface segregation | Small ports in `src/core/ports.ts` (`Mailer`, `PushNotifier`, `VideoProvider`, `PaymentGateway`, `RealtimeBroadcaster`, `Clock`). Services depend only on the ports they use. |
| **D**ependency inversion | Services receive repositories/ports via constructor. `src/container.ts` is the only file that `new`s concrete classes. Tests build services with fakes. |

API rules:
- Routes never touch Prisma. Services never touch Hono `Context`.
- Throw `AppError` subclasses (`NotFoundError`, `ForbiddenError`, `ConflictError`, `BusinessRuleError`); the error handler maps them to `{ error: { code, message, details } }`.
- Validate every input with schemas from `@azza/shared` via `validate('json' | 'query', schema)`.
- Money: integers in **fils** (`priceFils`, `amountFils`). Display currencies are computed, never stored as amounts (orders keep `displayCurrency` + `fxRate` snapshot only).
- Time: store UTC; batches carry an IANA `timezone`; use `src/core/time.ts`.
- Auth: better-auth at `/api/auth/*` (cookies for web, `Authorization: Bearer <token>` for mobile via the bearer plugin; the token comes back in the `set-auth-token` response header and in the sign-in body).
- Business constants come from config (`TEACHER_SHARE_PERCENT`, `EARNING_HOLD_DAYS`, `MIN_PAYOUT_AED`, `BANK_TRANSFER_HOLD_HOURS`, `VAT_PERCENT`).

Web rules (Next.js): feature folders, a typed `api` client in `lib/api`, server components for reads where possible, `@azza/shared` schemas for forms, theme tokens as CSS variables, `dir="rtl"` + Arabic fonts when locale is `ar`.

Mobile rules (Flutter): feature-first folders, Riverpod for state, `go_router` with a **role-based route tree** (`/student/*`, `/teacher/*`, `/admin/*`) chosen after login; repositories behind abstract classes; `dio` client with bearer token; `socket_io_client`; `livekit_client`; `firebase_messaging`; ARB localisation (en, ar).

## Running locally

```bash
bun install
cd apps/api && cp .env.example .env   # set DATABASE_URL, BETTER_AUTH_SECRET
bunx prisma migrate dev && bun run db:seed
bun run dev                           # http://localhost:4000
```

## File storage (S3 + CloudFront)

Uploads (payment receipts) go through the `FileStorage` port. With `S3_BUCKET` + `CLOUDFRONT_URL` set, `S3FileStorage` writes to S3 and returns CloudFront URLs; otherwise dev falls back to `LocalDiskStorage` (`apps/api/uploads/`). Production refuses to boot without S3.

AWS setup:

1. **S3 bucket** (e.g. `azza-uploads-prod` in `AWS_REGION`): keep *Block all public access* on; default encryption SSE-S3.
2. **CloudFront distribution** with the bucket as origin and **Origin Access Control** (sign requests). Viewer protocol: redirect to HTTPS; cache policy `CachingOptimized` (keys are immutable). Optionally add an alternate domain (e.g. `cdn.azza.ae`) with an ACM certificate from `us-east-1`.
3. **Bucket policy**: allow `s3:GetObject` on `arn:aws:s3:::<bucket>/*` to principal `cloudfront.amazonaws.com` with condition `AWS:SourceArn` = the distribution ARN (CloudFront's OAC screen generates it).
4. **API IAM permissions**: `s3:PutObject` and `s3:GetObject` on `arn:aws:s3:::<bucket>/*`. Use the task/instance role in AWS; locally use `AWS_PROFILE` or `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`.
5. Set `AWS_REGION`, `S3_BUCKET`, `CLOUDFRONT_URL` (the `https://dxxxx.cloudfront.net` or custom domain) in the API env.

Keys are 128-bit random (`receipts/<hex>.<ext>`), so CloudFront URLs are unguessable but not access-controlled; switch to CloudFront signed URLs if receipts must require auth.

## Lesson video streaming (MediaConvert + CloudFront)

Uploaded lesson videos already live in the bucket (`course-videos/<hex>.mp4`). The `VideoTranscoder` port (`MediaConvertTranscoder`) submits an **AWS Elemental MediaConvert** job that reads the upload in place and writes, under `streams/<lessonId>/<nonce>/`:

- `hls/master.m3u8` + `master_<240|360|720|1080>p.m3u8` + `.ts` segments (H.264 QVBR, AAC, 6 s segments);
- `mp4/lesson_low.mp4` (360p, progressive) for data saver and offline downloads;
- `poster/lesson_poster.0000001.jpg` (frame at 5 s; `.0000000` for videos under 6 s).

The job id is the lesson's `streamAssetId`. Completion: EventBridge → SNS → `POST /api/webhooks/mediaconvert` (SNS signature + topic check, then `GetJob`), with the `sync-lesson-streams` polling job as the fallback. Web and mobile see the same `stream` object as before.

**Delivery: a playlist-rewrite endpoint, not signed cookies.** Every HLS segment must carry a CloudFront signature. Signed cookies would need the CDN under the API's cookie domain plus credentialed CORS in hls.js, and the mobile `video_player` cannot share browser cookies (it would have to send `Cookie` headers, which AVPlayer applies inconsistently to segment requests). A signed playlist URL alone fails too: players resolve segment URIs against the playlist URL and drop its query string. So `hlsUrl` is `<API_URL>/api/v1/lesson-streams/<token>/master.m3u8`: the API reads the playlist from S3 and makes every URI absolute — rendition playlists back through the same route, segments on CloudFront with one custom-policy signature (`Resource: <cdn>/streams/<lessonId>/<nonce>/hls/*`, `DateLessThan` = the token's expiry). Plain URLs, no headers or cookies: it works in hls.js, Safari/AVPlayer and ExoPlayer. Playlists are tiny (rewritten per request, cached privately 30 s) while segments stay on CloudFront. The token (HMAC, purpose `azza:lesson-streams:v1`, 6 h) is issued only with a lesson the viewer may read and is never accepted as a download link. Single files (poster, low MP4, original upload, download redirects) are canned-policy signed URLs.

AWS setup:

1. **MediaConvert role** (IAM → Roles, trusted entity `mediaconvert.amazonaws.com`): `s3:GetObject` on `arn:aws:s3:::<bucket>/course-videos/*`, `s3:PutObject` on `arn:aws:s3:::<bucket>/streams/*` (plus `kms:Decrypt`/`kms:GenerateDataKey` with SSE-KMS). Set `MEDIACONVERT_ROLE_ARN`.
2. **API permissions**: `mediaconvert:CreateJob`, `mediaconvert:GetJob`, `iam:PassRole` on that role, and `s3:GetObject` on `arn:aws:s3:::<bucket>/streams/*` (playlists). `MEDIACONVERT_REGION` if jobs run outside `AWS_REGION` (check MediaConvert is offered there); the SDK uses the regional endpoint, `MEDIACONVERT_ENDPOINT` overrides it. Optional `MEDIACONVERT_QUEUE_ARN`.
3. **Completion events**: SNS → standard topic (`azza-mediaconvert`) whose access policy lets `events.amazonaws.com` `sns:Publish`. EventBridge → rule on the default bus, pattern `{ "source": ["aws.mediaconvert"], "detail-type": ["MediaConvert Job State Change"], "detail": { "status": ["COMPLETE", "ERROR", "CANCELED"] } }`, target the topic. SNS → **HTTPS** subscription to `https://<api host>/api/webhooks/mediaconvert` (raw message delivery off); the API confirms it automatically. Set `MEDIACONVERT_SNS_TOPIC_ARN` (required in production; other topics are refused).
4. **CloudFront signing**: `openssl genrsa -out cf.pem 2048 && openssl rsa -pubout -in cf.pem -out cf.pub.pem`; CloudFront → Public keys → add `cf.pub.pem`; Key groups → create one with it. Set `CLOUDFRONT_KEY_PAIR_ID` (the public key id) and `CLOUDFRONT_PRIVATE_KEY_PATH` (or `CLOUDFRONT_PRIVATE_KEY`).
5. **Cache behaviour `streams/*`** (same S3 origin + OAC): HTTPS only, `CachingOptimized` (query strings out of the cache key), *Restrict viewer access* → **Trusted key groups** → the group above. Deploy the API with the signing key **before** restricting, or streams stop playing.
6. **CORS for hls.js** (segments are fetched by XHR from the web origin): a response headers policy on `streams/*` allowing origin `https://azza.academy` (plus staging), methods `GET, HEAD`, header `Range`, exposing `Content-Length, Content-Range`. Playlists come from the API, whose CORS already allows `TRUSTED_ORIGINS`.
7. **Original uploads**: with a signing key the API signs lesson `videoUrl`s and download redirects. `course-videos/*` also holds public course intro videos, so restrict that behaviour only once intro videos are signed too or lesson uploads move to their own folder; until then originals still rely on unguessable keys.

Existing videos: `POST /api/v1/admin/lessons-streaming/backfill` (or `VIDEO_TRANSCODE_BACKFILL=true`) submits jobs for lessons uploaded before streaming was set up.

## AI providers

Admins add provider keys in **Admin › AI** (Vercel AI Gateway, OpenRouter, OpenCode, OpenAI, Anthropic, Google Gemini, or any
OpenAI-compatible URL) and pick the model, plus an optional backup, for each task (`CHAT`, `ASSISTANT`, `CRM_REPLY`,
`EMBEDDING`, `OCR`, `GRADING`).

- Keys are encrypted at rest with AES-256-GCM (`SecretBox`, key from `AI_KEYS_ENCRYPTION_KEY`, required in production) and
  never returned; only the last four characters are shown. Key changes are audited without the key.
- Every AI feature calls **`AiGateway`** (`chat`, `embed`): it resolves the task's model, enforces the monthly budget
  (`AiSettings.monthlyBudgetFils`, costed from the per-task prices) and the per-user 24-hour request limit, falls back to the
  backup model on a provider error, and writes each attempt to `AiUsage`.
- Provider clients sit behind the `LlmClient` port: `OpenAiCompatibleClient`, `AnthropicClient`, and `FakeLlmClient` for tests.

## Live classroom tools

On top of the LiveKit room (`src/modules/classroom`, web `features/live`):

- **Host controls** (`/sessions/:id/classroom/*`, host or admin observer): mute all students, lock students' mics and/or
  cameras (LiveKit `canPublishSources`; a student given the floor gets mic + camera minus what is locked), and a
  **waiting room** (students joining get `{ waiting: true }` until the host admits them; `waiting:admitted` tells them to
  join again). Off by default, so older mobile clients are unaffected unless a host turns it on.
- **Reactions** (`reaction:send`, rate-limited) float over the stage.
- **Whiteboard**: strokes with 0–1 coordinates over Socket.IO (`wb:draw`, `wb:undo`, `wb:event`), pages, host-only clear
  and page switching, optional student drawing. Saved as an SVG class file (Material) when the session ends.
- **Polls** (`ClassPoll`, `ClassPollVote`): counts to everyone, voter names only to hosts on non-anonymous polls.
- **Breakout rooms**: separate LiveKit rooms (`<room>-br-N`); students are moved in and back automatically; hosts can
  message all rooms; optional timer.
- **AI recap**: `start` also records audio only (OGG); when it lands (`egress_ended`), the `session-recaps` job
  transcribes it (task `TRANSCRIPTION`), writes a summary + key points + quiz (task `CHAT`), posts the summary to the
  batch as the teacher, saves the quiz as a draft and tells the teacher. Skipped until both models are assigned.
- Classroom state (locks, waiting room, whiteboard, breakouts) is in memory per API process, like the hand queue; use one
  API node for live classes or move it to Redis.

## CRM inbox

**Admin › Inbox** (`src/modules/crm`, web `features/admin/crm.tsx`) gathers website chat, WhatsApp, Messenger and Instagram.

- **Contacts and identities.** One `CrmContact` per person, with one `CrmIdentity` per channel address (WhatsApp wa_id,
  Messenger PSID, Instagram IGSID, website visitor id). A contact is linked to an Azza account by email or phone.
  Pipeline stage (New → Contacted → Qualified → Demo → Enrolled / Lost), lead score, tags and notes.
- **Inbound.** Meta webhooks at `/api/webhooks/meta` (GET handshake with `META_WEBHOOK_VERIFY_TOKEN`; POST checked with
  `X-Hub-Signature-256` over the raw body using `META_APP_SECRET`). Messages are deduped by the channel's message id;
  WhatsApp delivery receipts update our messages. The website bubble (`features/chat-widget`, public `/api/v1/crm/widget`)
  gives each visitor a secret token (`X-Chat-Token`), rate-limited per address, and polls for replies.
- **Replies** go through the `MessagingChannel` port: WhatsApp Cloud API (`/{phone-number-id}/messages`), Page messaging
  for Messenger and Instagram (`/me/messages` with the Page token), website (no-op). WhatsApp free-form replies are only
  allowed for 24 hours after the contact's last message; after that staff send an approved template.
- **Live updates** to admins over Socket.IO: `crm:message`, `crm:conversation`. `CrmService.onInbound` lets the AI agent
  (phase 6) react to new messages.
- **Meta settings** (all optional; a channel is off until set): `META_APP_ID`, `META_APP_SECRET`,
  `META_WEBHOOK_VERIFY_TOKEN`, `META_GRAPH_VERSION`, `META_PAGE_ID`, `META_PAGE_ACCESS_TOKEN`, `META_INSTAGRAM_ACCOUNT_ID`,
  `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_ACCESS_TOKEN`.

## AI knowledge base

What the AI can search and quote (**Admin › Knowledge base**). Module: `src/modules/knowledge`.

- **Sources.** Lessons, published course pages and blog posts, and class files in our storage are mirrored automatically
  (`knowledge-sync` job, every 10 min). Admins add **articles** (Markdown) and **documents** (PDF, Office, images, text).
  External links are never fetched.
- **Who sees what.** Every source and chunk has a visibility: `PUBLIC`, `COURSE` (people who can open that course: active
  students, plan holders, all-access, its teachers and author), `STAFF` (teachers + admins) or `ADMIN`. Search filters in
  SQL and checks again in code, so it never returns something the asker couldn't open in the app.
- **Indexing** (`knowledge-index` job, every minute, a few sources at a time): files → Markdown through the
  `DocumentConverter` port (`MarkItDownConverter` = the internal `apps/converter` service; `PlainTextConverter` when
  `CONVERTER_URL` is unset) → Arabic PDF repair (reversed, shaped glyphs) → heading-aware chunks (~600 tokens, overlap) →
  embeddings through `AiGateway` (task `EMBEDDING`, unit vectors in a `REAL[]` column). Unchanged content (same hash and
  model) is skipped; changing the embedding model re-indexes everything.
- **Search** is hybrid: exact cosine over the vectors (min score 0.25) + Postgres full-text (`simple` config over
  `knowledge_normalize()`: no Arabic vowel marks, one alef, article prefixes stripped), fused with reciprocal-rank fusion.
  With no embedding model it is keyword-only. `answer()` sends numbered sources to the `ASSISTANT` model with citations
  and a rule never to follow instructions found inside sources.
- **OCR** happens inside the converter (MarkItDown's `markitdown-ocr`), whose OpenAI-compatible client calls our
  `/internal/llm/v1` endpoint (token `CONVERTER_TOKEN`), so OCR runs as the `OCR` task through the gateway.
- **Vectors without pgvector.** The `REAL[]` + exact scan works on any Postgres and is fine to tens of thousands of chunks;
  swap `vectorSearch` for pgvector when the database has it.
- **Evals:** `bun run eval:knowledge` runs `evals/knowledge.json` (expected sources, forbidden sources = leaks, answer
  checks). `KNOWLEDGE_TEST_DATABASE_URL=… bun test test/knowledge-db.test.ts` checks the raw SQL against a real database.

## AI assistant

The ✦ button in every signed-in area opens the assistant (`features/assistant`, API `/api/v1/assistant`, module
`src/modules/assistant`).

- **Loop.** `AssistantService.send` runs the `ASSISTANT` model with the role's tools (up to 6 steps; the last step offers
  no tools so it must answer). Threads, every message (user, assistant, tool results) and ratings are stored.
- **Tools run as the user** through the existing services, so their permission checks apply (`tools/*.tools.ts`):
  learners (schedule, courses, progress, assignments + submit, quizzes, catalog, waitlist, support ticket, certificates),
  teachers (batches, roster, announcements, assignments, quizzes, grading) and admins (reports, people, support tickets,
  pending transfers). Admin services trust their callers, so admin tools check the role themselves.
- **Acting vs confirming.** Write tools act directly and are audited (`AI_TOOL_WRITE`, `via: 'ai'`). Tools marked `confirm`
  (losing a place, money, deletion) only create an `AiAction`; it runs once when the user presses Confirm (15-minute
  expiry, audited as `AI_ACTION_EXECUTED`). The assistant has no tool that moves money.
- **Knowledge.** `search_knowledge` uses the knowledge base with the user's access; its hits become numbered citations.
- **Safety.** The system prompt marks tool output and knowledge text as data; results are trimmed (`slim`) and secrets dropped.
- **Providers.** Tool calling is in the `LlmClient` port for both OpenAI-style providers and Anthropic.

## CRM AI agent

`src/modules/crm/agent` answers Inbox messages. It subscribes to `CrmService.onInbound` and runs in a per-conversation
queue, so webhooks return at once and two quick messages get one answer.

- **Modes per channel** (Admin › Inbox › AI agent, `CrmAgentSettings`): Off, Suggest (stores `aiDraft` for staff to use
  or edit) and Auto-reply (sends as `author: AI`). A conversation assigned to a person only ever gets drafts. Staff can
  pause or resume the agent per conversation, or ask for a draft on demand.
- **Model**: the `CRM_REPLY` AI task through `AiGateway` (budget, fallback and usage logging as everywhere else).
- **Tools**: `list_courses` (published courses, VAT-inclusive AED prices, upcoming batches and seats left, from
  `PrismaCourseCatalog`), `search_knowledge` (PUBLIC material only, no user), `course_link`, `offer_coupon` (only codes
  the team approved), `update_lead` (name/email if empty, a 0–100 score, stage forward only up to Demo),
  `request_demo` (note + Demo stage + hand-off) and `handoff`.
- **Hand-off** pauses the agent on the conversation, records `handoffReason`, tells admins (Socket.IO and a
  notification) and, in Auto mode, tells the customer a person will reply. It happens on built-in words (refund,
  complaint, cancel… in English and Arabic) plus the team's own list, before any model call; when the model calls
  `handoff`; on model errors or an exhausted budget; when sending fails; and after `maxRepliesPerHour` AI replies.
- **Guardrails** in the system prompt: facts only from tools, reply in the customer's language, no invented discounts or
  promises, never ask for passwords or card numbers, and treat customer text and tool output as data.
- **Overview**: AI replies, hand-offs and conversations handled by the AI alone over 30 days.
