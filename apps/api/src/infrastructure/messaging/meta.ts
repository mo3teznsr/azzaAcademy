import { createHmac, timingSafeEqual } from 'node:crypto';
import type { CrmChannel, InboundMessage, MessagingChannel, StatusUpdate } from '../../core/ports';

/** The channel refused or failed; `message` is safe to show staff, `code` is Meta's error code when there is one. */
export class ChannelSendError extends Error {
  constructor(
    message: string,
    readonly code: number | null,
  ) {
    super(message);
  }
}

/** WhatsApp error 131047: more than 24 hours since the customer last wrote; only a template can be sent. */
export const WA_REENGAGEMENT = 131047;

/** Checks `X-Hub-Signature-256` (HMAC-SHA256 of the raw body with the app secret). */
export function verifyMetaSignature(rawBody: string, header: string | undefined, appSecret: string): boolean {
  if (!header?.startsWith('sha256=')) return false;
  const expected = Buffer.from(createHmac('sha256', appSecret).update(rawBody, 'utf8').digest('hex'));
  const given = Buffer.from(header.slice('sha256='.length));
  return expected.length === given.length && timingSafeEqual(expected, given);
}

type Fetch = (input: string, init: RequestInit) => Promise<Response>;

async function graphPost(fetchFn: Fetch, url: string, token: string, body: unknown): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetchFn(url, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new ChannelSendError('Could not reach Meta', null);
  }
  const json = (await res.json().catch(() => ({}))) as { error?: { message?: string; code?: number; error_data?: { details?: string } } } & Record<string, unknown>;
  if (!res.ok || json.error) {
    const e = json.error;
    throw new ChannelSendError(`${e?.message ?? `Meta answered ${res.status}`}${e?.error_data?.details ? ` (${e.error_data.details})` : ''}`.slice(0, 300), e?.code ?? null);
  }
  return json;
}

/** WhatsApp Cloud API: POST /{phone-number-id}/messages. */
export class WhatsAppChannel implements MessagingChannel {
  readonly channel = 'WHATSAPP' as const;
  readonly configured = true;
  constructor(
    private readonly cfg: { phoneNumberId: string; token: string; version: string },
    private readonly fetchFn: Fetch = fetch,
  ) {}

  private url() {
    return `https://graph.facebook.com/${this.cfg.version}/${this.cfg.phoneNumberId}/messages`;
  }

  async sendText(to: string, text: string) {
    const r = await graphPost(this.fetchFn, this.url(), this.cfg.token, { messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'text', text: { preview_url: true, body: text } });
    return { externalId: ((r.messages as { id?: string }[] | undefined)?.[0]?.id ?? null) as string | null };
  }

  /** An approved template (outside the 24-hour window). `params` fill the body's {{1}}, {{2}}… */
  async sendTemplate(to: string, template: { name: string; language: string; params: string[] }) {
    const components = template.params.length ? [{ type: 'body', parameters: template.params.map((text) => ({ type: 'text', text })) }] : [];
    const r = await graphPost(this.fetchFn, this.url(), this.cfg.token, { messaging_product: 'whatsapp', to, type: 'template', template: { name: template.name, language: { code: template.language }, components } });
    return { externalId: ((r.messages as { id?: string }[] | undefined)?.[0]?.id ?? null) as string | null };
  }
}

/** Messenger and Instagram messaging through the Page: POST /me/messages with the Page access token. */
export class PageMessagingChannel implements MessagingChannel {
  readonly configured = true;
  constructor(
    readonly channel: 'MESSENGER' | 'INSTAGRAM',
    private readonly cfg: { token: string; version: string },
    private readonly fetchFn: Fetch = fetch,
  ) {}

  async sendText(to: string, text: string) {
    const r = await graphPost(this.fetchFn, `https://graph.facebook.com/${this.cfg.version}/me/messages`, this.cfg.token, { recipient: { id: to }, messaging_type: 'RESPONSE', message: { text } });
    return { externalId: (typeof r.message_id === 'string' ? r.message_id : null) as string | null };
  }
}

/** Website chat: nothing to send, the visitor's widget reads replies from the API. */
export class WebsiteChannel implements MessagingChannel {
  readonly channel = 'WEBSITE' as const;
  readonly configured = true;
  async sendText() {
    return { externalId: null };
  }
}

/** A channel whose Meta values are missing: sending explains what to set. */
export class UnconfiguredChannel implements MessagingChannel {
  readonly configured = false;
  constructor(readonly channel: CrmChannel) {}
  async sendText(): Promise<{ externalId: string | null }> {
    throw new ChannelSendError(`${this.channel} is not connected yet (set its Meta values on the server)`, null);
  }
}

const ATTACH_TYPES = new Set(['image', 'audio', 'video', 'file', 'document', 'sticker']);

/** Meta webhook body → inbound messages and delivery receipts, for WhatsApp, Page (Messenger) and Instagram objects. */
export function parseMetaWebhook(body: unknown): { messages: InboundMessage[]; statuses: StatusUpdate[] } {
  const messages: InboundMessage[] = [];
  const statuses: StatusUpdate[] = [];
  const b = body as { object?: string; entry?: unknown[] } | null;
  if (!b || !Array.isArray(b.entry)) return { messages, statuses };

  if (b.object === 'whatsapp_business_account') {
    for (const entry of b.entry as { changes?: { field?: string; value?: Record<string, unknown> }[] }[]) {
      for (const change of entry.changes ?? []) {
        const v = change.value ?? {};
        const names = new Map(((v.contacts as { wa_id?: string; profile?: { name?: string } }[] | undefined) ?? []).map((c) => [c.wa_id ?? '', c.profile?.name ?? '']));
        for (const m of (v.messages as Record<string, unknown>[] | undefined) ?? []) {
          const type = String(m.type ?? '');
          const from = String(m.from ?? '');
          if (!from || !m.id) continue;
          const text =
            type === 'text'
              ? String((m.text as { body?: string } | undefined)?.body ?? '')
              : type === 'button'
                ? String((m.button as { text?: string } | undefined)?.text ?? '')
                : type === 'interactive'
                  ? String(((m.interactive as { button_reply?: { title?: string }; list_reply?: { title?: string } } | undefined)?.button_reply?.title ?? (m.interactive as { list_reply?: { title?: string } } | undefined)?.list_reply?.title) ?? '')
                  : String(((m[type] as { caption?: string } | undefined)?.caption) ?? '');
          messages.push({
            channel: 'WHATSAPP',
            externalUserId: from,
            name: names.get(from) || null,
            text,
            externalMessageId: String(m.id),
            attachments: ATTACH_TYPES.has(type) ? [{ type: type === 'document' ? 'file' : type === 'sticker' ? 'image' : type }] : [],
            at: m.timestamp ? new Date(Number(m.timestamp) * 1000) : new Date(),
          });
        }
        for (const s of (v.statuses as { id?: string; status?: string; errors?: { title?: string; message?: string }[] }[] | undefined) ?? []) {
          if (!s.id || !s.status) continue;
          statuses.push({ externalMessageId: s.id, status: s.status, error: s.errors?.[0] ? (s.errors[0].message ?? s.errors[0].title ?? null) : null });
        }
      }
    }
  }

  if (b.object === 'page' || b.object === 'instagram') {
    const channel = b.object === 'page' ? 'MESSENGER' : 'INSTAGRAM';
    for (const entry of b.entry as { messaging?: Record<string, unknown>[] }[]) {
      for (const ev of entry.messaging ?? []) {
        const msg = ev.message as { mid?: string; text?: string; is_echo?: boolean; attachments?: { type?: string; payload?: { url?: string } }[] } | undefined;
        const sender = (ev.sender as { id?: string } | undefined)?.id;
        // Echoes are our own outgoing messages; postbacks/reads/deliveries are ignored here.
        if (!msg || msg.is_echo || !msg.mid || !sender) continue;
        messages.push({
          channel,
          externalUserId: sender,
          name: null,
          text: msg.text ?? '',
          externalMessageId: msg.mid,
          attachments: (msg.attachments ?? []).map((a) => ({ type: a.type && ATTACH_TYPES.has(a.type) ? (a.type === 'document' ? 'file' : a.type) : 'file', url: a.payload?.url })),
          at: ev.timestamp ? new Date(Number(ev.timestamp)) : new Date(),
        });
      }
    }
  }
  return { messages, statuses };
}
