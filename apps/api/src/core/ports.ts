// Ports (interfaces) that services depend on. Adapters in src/infrastructure implement them,
// so swapping Stripe, LiveKit, SMTP or Firebase never touches business logic (DIP).

export interface Clock {
  now(): Date;
}

export interface MailMessage {
  to: string;
  subject: string;
  html: string;
  text?: string;
}
export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

export interface PushMessage {
  tokens: string[];
  title: string;
  body: string;
  data?: Record<string, string>;
}
export interface PushNotifier {
  send(message: PushMessage): Promise<{ invalidTokens: string[] }>;
}

export interface RealtimeBroadcaster {
  toUser(userId: string, event: string, payload: unknown): void;
  toSession(sessionId: string, event: string, payload: unknown): void;
  toRole(role: 'STUDENT' | 'TEACHER' | 'ADMIN', event: string, payload: unknown): void;
}

export interface VideoGrant {
  roomName: string;
  identity: string;
  name: string;
  canPublish: boolean;
  canPublishData: boolean;
  isHost: boolean;
  /** Invisible to other participants (admin observers). */
  hidden?: boolean;
  metadata?: string;
  /** When set, only these sources may be published (supersedes canPublish). */
  publishSources?: PublishSource[];
}
/** What a participant may publish: mic, camera, screen. */
export type PublishSource = 'microphone' | 'camera' | 'screen';
export interface RoomParticipant {
  identity: string;
  name: string;
  /** From the token metadata (`{ role }`): host, student or observer. */
  role: string | null;
}
export interface RoomInfo {
  name: string;
  numParticipants: number;
  createdAt: Date | null;
  recording: boolean;
}
export interface VideoWebhookEvent {
  event: string;
  roomName?: string;
  participantIdentity?: string;
  egressId?: string;
  fileUrl?: string;
  at: Date;
}
export interface VideoProvider {
  readonly serverUrl: string;
  createJoinToken(grant: VideoGrant): Promise<string>;
  ensureRoom(roomName: string, opts: { emptyTimeoutSec: number; maxParticipants: number }): Promise<void>;
  listRooms(): Promise<RoomInfo[]>;
  closeRoom(roomName: string): Promise<void>;
  muteParticipant(roomName: string, identity: string): Promise<void>;
  removeParticipant(roomName: string, identity: string): Promise<void>;
  /** Grant/revoke publish (camera + mic) rights for a participant already in the room. */
  setCanPublish(roomName: string, identity: string, canPublish: boolean): Promise<void>;
  /** Exactly which sources a participant already in the room may publish (empty = listen only). */
  setPublishSources(roomName: string, identity: string, sources: PublishSource[]): Promise<void>;
  listParticipants(roomName: string): Promise<RoomParticipant[]>;
  startRecording(roomName: string): Promise<{ egressId: string }>;
  /** A small audio-only recording (OGG) for transcription and the AI recap. */
  startAudioRecording(roomName: string): Promise<{ egressId: string }>;
  stopRecording(egressId: string): Promise<void>;
  parseWebhook(rawBody: string, authHeader: string | undefined): Promise<VideoWebhookEvent>;
}

export interface CreatePaymentIntentArgs {
  amountFils: number; // AED minor units — always AED
  reference: string;
  customerEmail: string;
  metadata: Record<string, string>;
}
export interface PaymentIntentResult {
  id: string;
  clientSecret: string;
}
/** A Stripe subscription as the webhook reports it. */
export interface WebhookSubscription {
  id: string;
  customerId: string;
  status: 'active' | 'past_due' | 'canceled' | 'incomplete' | 'unpaid';
  currentPeriodEnd: Date;
  cancelAtPeriodEnd: boolean;
  priceId: string;
  /** Carries our `subscriptionRef` (the Subscription row id). */
  metadata: Record<string, string>;
  /** True when the gateway re-read the subscription from Stripe for this event, so the state is current rather than a delayed snapshot. */
  fresh?: boolean;
}
/** A Stripe invoice of a subscription, in AED fils. */
export interface WebhookInvoice {
  id: string;
  subscriptionId: string | null;
  amountPaidFils: number;
  feeFils: number;
  periodStart: Date;
  periodEnd: Date;
  billingReason: string | null;
  /** The subscription's metadata snapshot on the invoice (`subscriptionRef`), when Stripe has it. */
  metadata?: Record<string, string>;
  customerId?: string | null;
}
export interface PaymentWebhookEvent {
  type: 'payment.succeeded' | 'payment.failed' | 'refund.succeeded' | 'dispute.opened' | 'dispute.closed' | 'subscription.updated' | 'invoice.paid' | 'invoice.failed' | 'ignored';
  paymentIntentId?: string;
  /** `refund.succeeded`: the invoice the refunded charge paid (a subscription charge), when there is one. */
  invoiceId?: string;
  /** `refund.succeeded`: the charge's cumulative refunded amount in fils. */
  amountRefundedFils?: number;
  /** `dispute.opened` / `dispute.closed`: the disputed amount in fils, and Stripe's dispute status (`won`, `lost`, `needs_response`, …). */
  disputeAmountFils?: number;
  disputeStatus?: string;
  /** Set for Stripe Checkout events; the order is found by it. */
  checkoutSessionId?: string;
  feeFils?: number;
  /** `subscription.updated` */
  subscription?: WebhookSubscription;
  /** `invoice.paid` and `invoice.failed` */
  invoice?: WebhookInvoice;
}
export interface CreateSubscriptionCheckoutArgs {
  priceId: string;
  customerEmail: string;
  /** Our Subscription row id; the return page polls by it. */
  reference: string;
  /** Goes on the Checkout Session and on the subscription (`subscriptionRef` links every later event). */
  metadata: Record<string, string>;
  successUrl: string;
  cancelUrl: string;
  /** Free until this moment (Stripe `subscription_data.trial_end`). */
  trialEnd?: Date;
  /** When the Checkout Session lapses (at least 30 minutes out). Keep it stable across retries so the idempotency key returns the same session. */
  expiresAt?: Date;
}
export interface CreateCheckoutSessionArgs {
  amountFils: number; // AED minor units — always AED
  reference: string;
  customerEmail: string;
  productName: string;
  metadata: Record<string, string>;
  successUrl: string;
  cancelUrl: string;
  expiresAt: Date;
}
export interface CheckoutSessionResult {
  id: string;
  url: string;
}
export interface UpsertRecordedProductArgs {
  productId?: string;
  name: string;
  courseId: string;
  monthlyFils: number;
  yearlyFils: number;
  currentMonthlyPriceId?: string;
  currentYearlyPriceId?: string;
}
export interface UpsertRecordedProductResult {
  productId: string;
  monthlyPriceId: string;
  yearlyPriceId: string;
}
export interface PaymentGateway {
  createPaymentIntent(args: CreatePaymentIntentArgs): Promise<PaymentIntentResult>;
  /** Hosted Stripe Checkout page; payment is confirmed only by the `checkout.session.*` webhook. */
  createCheckoutSession(args: CreateCheckoutSessionArgs): Promise<CheckoutSessionResult>;
  refund(paymentIntentId: string, amountFils: number): Promise<void>;
  /**
   * Creates or renames the course's Stripe Product and makes sure it has one AED Price per plan, VAT-inclusive
   * (the pre-VAT args are grossed up with the seat-checkout VAT rule). A changed inclusive amount creates a new Price and archives the old one; subscribers keep the Price they signed up on.
   */
  upsertRecordedProduct(args: UpsertRecordedProductArgs): Promise<UpsertRecordedProductResult>;
  /** Hosted Checkout in subscription mode; state is driven by the `customer.subscription.*` and `invoice.*` webhooks. */
  createSubscriptionCheckout(args: CreateSubscriptionCheckoutArgs): Promise<CheckoutSessionResult>;
  /** Closes an unfinished Checkout Session. 'completed' means the learner already paid, so a new one must not be started. */
  expireCheckoutSession(sessionId: string): Promise<'expired' | 'completed'>;
  setCancelAtPeriodEnd(subscriptionId: string, cancel: boolean): Promise<void>;
  cancelNow(subscriptionId: string): Promise<void>;
  /** Moves the subscription to another Price, prorating (`create_prorations`). */
  switchPlan(subscriptionId: string, newPriceId: string): Promise<{ currentPeriodEnd: Date }>;
  /** Stripe Customer Portal (update card, invoices). */
  customerPortalUrl(customerId: string, returnUrl: string): Promise<string>;
  refundInvoice(invoiceId: string, amountFils: number): Promise<void>;
  parseWebhook(rawBody: string, signature: string | undefined): Promise<PaymentWebhookEvent>;
}

/** Tabby "pay in 4" (UAE, api.tabby.ai). Amounts are fils here; the adapter converts to Tabby's decimal strings. */
export type TabbyPaymentStatus = 'CREATED' | 'AUTHORIZED' | 'CLOSED' | 'REJECTED' | 'EXPIRED';
export interface TabbyBuyer {
  name: string;
  email: string;
  /** E.164 (Tabby accepts +971…). */
  phone: string;
}
export interface TabbyEligibilityArgs {
  amountFils: number;
  buyer: TabbyBuyer;
}
export interface TabbyEligibilityResult {
  eligible: boolean;
  /** `not_available`, `order_amount_too_high`, `order_amount_too_low`, … when not eligible. */
  rejectionReason: string | null;
}
export interface TabbyCreateSessionArgs {
  /** Our order reference (Tabby `order.reference_id`). */
  reference: string;
  /** Equals subtotal − discount + VAT (Tabby validates the lines add up). */
  amountFils: number;
  subtotalFils: number;
  discountFils: number;
  vatFils: number;
  buyer: TabbyBuyer;
  registeredSince: Date | null;
  item: { reference: string; title: string; category: string };
  lang: 'ar' | 'en';
  successUrl: string;
  cancelUrl: string;
  failureUrl: string;
}
export interface TabbySessionResult {
  /** `created` = the customer can pay at `webUrl`; `rejected` = hide Tabby and show `rejectionReason`. */
  status: 'created' | 'rejected' | 'expired';
  paymentId: string | null;
  webUrl: string | null;
  rejectionReason: string | null;
}
export interface TabbyPayment {
  id: string;
  status: TabbyPaymentStatus;
  amountFils: number;
  currency: string;
  /** Our order reference echoed back (`order.reference_id`). */
  referenceId: string | null;
  capturedFils: number;
  refundedFils: number;
}
export interface TabbyGateway {
  /** Background pre-scoring: may this buyer pay this amount with Tabby? */
  checkEligibility(args: TabbyEligibilityArgs): Promise<TabbyEligibilityResult>;
  /** `POST /api/v2/checkout` with the full payload; creates the session and its payment. */
  createSession(args: TabbyCreateSessionArgs): Promise<TabbySessionResult>;
  /** `GET /api/v2/payments/{id}` — the source of truth after a redirect or webhook. */
  getPayment(paymentId: string): Promise<TabbyPayment>;
  /** `POST /api/v2/payments/{id}/captures`; `referenceId` is Tabby's idempotency key. */
  capture(paymentId: string, amountFils: number, referenceId: string): Promise<TabbyPayment>;
  /** `POST /api/v2/payments/{id}/refunds` (CLOSED payments only); `referenceId` is Tabby's idempotency key. */
  refund(paymentId: string, amountFils: number, referenceId: string, reason: string): Promise<void>;
  /**
   * Tabby signs webhooks with the static header set at registration (`header.title` / `header.value`).
   * Returns the payment id the notification is about, or throws when the header does not match.
   */
  parseWebhook(rawBody: string, header: (name: string) => string | undefined): { paymentId: string; status: string };
}

export interface StoredFile {
  /** Storage key, e.g. `receipts/3f9c….pdf` — safe to put in a URL path. */
  key: string;
  /** Absolute public URL the file is served from. */
  url: string;
}
export interface FileStorage {
  save(file: { folder: string; extension: string; contentType: string; bytes: Uint8Array }): Promise<StoredFile>;
  /** `null` when the key is unknown or malformed. */
  read(key: string): Promise<{ bytes: Uint8Array; contentType: string } | null>;
  /** The key of a URL this storage returned from `save`, or `null` for any other URL. */
  keyFromUrl(url: string): string | null;
  /** Removes a stored file; a missing or malformed key is a no-op. Optional so simple fakes need not implement it. */
  delete?(key: string): Promise<void>;
}

export type TranscodeStatus = 'PROCESSING' | 'READY' | 'FAILED';

/** A transcoded lesson video. URLs are unsigned CDN URLs; the `MediaUrlSigner` signs them per viewer. */
export interface TranscodeAsset {
  assetId: string;
  status: TranscodeStatus;
  /** HLS master playlist with every rendition (adaptive bitrate). */
  hlsUrl: string | null;
  posterUrl: string | null;
  /** Lowest progressive MP4 rendition (data saver, offline downloads). */
  lowMp4Url: string | null;
  durationSec: number | null;
  /** Heights ready so far, e.g. `[240, 360, 720]`. */
  renditions: number[];
  error?: string | null;
}

/**
 * Turns an uploaded lesson video into adaptive HLS (`MediaConvertTranscoder`: AWS Elemental MediaConvert writing into our
 * S3 bucket under `streams/`), or does nothing (`DisabledVideoTranscoder`) when not configured. The source is the
 * uploaded file in our bucket, named by its CloudFront URL.
 */
export interface VideoTranscoder {
  /** `mediaconvert`, or `disabled` (then every other method throws). */
  readonly provider: string;
  readonly enabled: boolean;
  /** `lessonId` names the output folder; `title` is unique per attempt (it carries a nonce). */
  createAsset(input: { sourceUrl: string; title: string; lessonId?: string }): Promise<{ assetId: string }>;
  getAsset(assetId: string): Promise<TranscodeAsset>;
  /**
   * Verifies a webhook and returns the asset it is about; null when it is about something we don't track (or was a
   * subscription handshake). Throws `AppError` 401 when the signature is wrong. The status is always re-read with
   * `getAsset`, never trusted from the body.
   */
  parseWebhook(rawBody: string, header: (name: string) => string | undefined): Promise<{ assetId: string } | null>;
  /** Text of an HLS playlist the service wrote (`url` is its unsigned CDN URL); null when missing or not one of ours. */
  readPlaylist(url: string): Promise<string | null>;
}

/**
 * Signs CDN URLs per viewer (`CloudFrontUrlSigner`: CloudFront signed URLs with a trusted key group), or leaves them as
 * they are (`UnsignedUrls`) when no signing key is configured.
 */
export interface MediaUrlSigner {
  readonly enabled: boolean;
  /** `url` is on the signed CDN (other origins, e.g. YouTube, are never signed). */
  covers(url: string): boolean;
  /** One file, until `expiresAt` (canned policy). Returns `url` unchanged when it is not covered. */
  signUrl(url: string, expiresAt: Date): string;
  /**
   * Query string (no `?`) that opens every URL starting with `prefixUrl` until `expiresAt` (custom policy with a
   * wildcard resource) — appended to each HLS segment in a rewritten playlist.
   */
  prefixQuery(prefixUrl: string, expiresAt: Date): string;
}

/** A StoreKit 2 transaction whose JWS signature, certificate chain, bundle id and environment were verified. */
export interface AppleTransaction {
  transactionId: string;
  originalTransactionId: string;
  productId: string;
  environment: 'Production' | 'Sandbox';
  /** UUID the app passed to StoreKit at purchase (`appAccountToken`) — we issue one per order. */
  appAccountToken: string | null;
  purchaseDate: Date | null;
  /** Price in milliunits of `currency` (e.g. 924000 = 924.00), when Apple includes it. */
  priceMilliunits: number | null;
  currency: string | null;
  revocationDate: Date | null;
  /** Auto-renewable subscriptions: when the paid period ends. */
  expiresDate?: Date | null;
  /** StoreKit product type, e.g. 'Auto-Renewable Subscription' or 'Consumable'. */
  type?: string | null;
}
/** App Store Server Notification V2, verified. */
export interface AppleNotification {
  notificationUUID: string;
  notificationType: string;
  subtype: string | null;
  environment: 'Production' | 'Sandbox';
  transaction: AppleTransaction | null;
  /** Subscriptions: the product the learner chose for the next renewal (`autoRenewProductId` of the signed renewal info). */
  renewalProductId?: string | null;
}
export interface AppleSignedDataVerifier {
  verifyTransaction(signedTransaction: string): Promise<AppleTransaction>;
  verifyNotification(signedPayload: string): Promise<AppleNotification>;
}

/** A part of an LLM message: text, or an image (https URL or `data:` URL) for vision and OCR. */
export type LlmContentPart = { type: 'text'; text: string } | { type: 'image'; url: string };
/** A tool call the model asked for; `arguments` is the parsed JSON object. */
export interface LlmToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}
export interface LlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | LlmContentPart[];
  /** assistant: the tools it called in this turn. */
  toolCalls?: LlmToolCall[];
  /** tool: which call this result answers. */
  toolCallId?: string;
}
/** A tool the model may call; `parameters` is a JSON Schema object. */
export interface LlmTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}
export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
}
export interface LlmChatRequest {
  model: string;
  messages: LlmMessage[];
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
  tools?: LlmTool[];
}
export interface LlmChatResult {
  text: string;
  usage: LlmUsage;
  /** Tools the model wants run before it answers (empty when it answered). */
  toolCalls?: LlmToolCall[];
}
export interface LlmEmbedResult {
  vectors: number[][];
  usage: LlmUsage;
}
/** One provider account (base URL + key). Adapters: `OpenAiCompatibleClient`, `AnthropicClient`, `FakeLlmClient`. */
export interface LlmClient {
  chat(req: LlmChatRequest): Promise<LlmChatResult>;
  embed(req: { model: string; input: string[]; signal?: AbortSignal }): Promise<LlmEmbedResult>;
  listModels(signal?: AbortSignal): Promise<{ id: string; name: string | null }[]>;
  /** Speech to text. Providers without it throw. */
  transcribe(req: { model: string; file: { bytes: Uint8Array; fileName: string; contentType: string }; language?: string; signal?: AbortSignal }): Promise<{ text: string; usage: LlmUsage }>;
}
export interface LlmClientConfig {
  provider: 'VERCEL' | 'OPENROUTER' | 'OPENCODE' | 'OPENAI' | 'ANTHROPIC' | 'GOOGLE' | 'CUSTOM';
  apiKey: string;
  baseUrl: string;
}
/** Builds a client for a saved credential (the container's `HttpLlmClientFactory`; tests pass fakes). */
export interface LlmClientFactory {
  create(config: LlmClientConfig): LlmClient;
}

export type CrmChannel = 'WEBSITE' | 'WHATSAPP' | 'MESSENGER' | 'INSTAGRAM';
export interface CrmAttachment {
  type: string;
  url?: string;
  name?: string;
}
/** A message a contact sent us on a channel (parsed from a webhook, or from the website widget). */
export interface InboundMessage {
  channel: CrmChannel;
  externalUserId: string;
  name: string | null;
  text: string;
  externalMessageId: string;
  attachments: CrmAttachment[];
  at: Date;
}
/** A delivery receipt for a message we sent (WhatsApp `statuses`). */
export interface StatusUpdate {
  externalMessageId: string;
  status: string;
  error: string | null;
}
/** Sends on one channel. Adapters: WhatsApp Cloud API, Page messaging (Messenger/Instagram), website (no-op). */
export interface MessagingChannel {
  readonly channel: CrmChannel;
  readonly configured: boolean;
  sendText(to: string, text: string): Promise<{ externalId: string | null }>;
  sendTemplate?(to: string, template: { name: string; language: string; params: string[] }): Promise<{ externalId: string | null }>;
}
/** A file turned into Markdown for indexing. */
export interface ConvertedDocument {
  markdown: string;
  /** A title found in the document (e.g. PDF metadata), when there is one. */
  title: string | null;
}
/**
 * Converts uploaded files (PDF, Office, images, HTML, EPUB…) to Markdown. Adapters: `MarkItDownConverter` (the internal
 * `apps/converter` service), `PlainTextConverter` (text formats only, when no service is configured), fakes in tests.
 */
export interface DocumentConverter {
  /** `markitdown`, or `plain-text` (then only text formats are accepted). */
  readonly name: string;
  accepts(fileName: string, contentType: string): boolean;
  convert(file: { bytes: Uint8Array; fileName: string; contentType: string }): Promise<ConvertedDocument>;
}
