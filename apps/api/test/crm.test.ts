import { createHmac } from 'node:crypto';
import { describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import { SOCKET_EVENTS, type CrmChannelName, type CrmStageName } from '@azza/shared';
import type { MessagingChannel, RealtimeBroadcaster } from '../src/core/ports';
import { errorHandler } from '../src/http/error-handler';
import type { AppEnv } from '../src/http/types';
import { FixedClock } from '../src/infrastructure/clock';
import { ChannelSendError, PageMessagingChannel, parseMetaWebhook, verifyMetaSignature, WhatsAppChannel, WA_REENGAGEMENT } from '../src/infrastructure/messaging/meta';
import type { AuditEntry, AuditLog } from '../src/modules/audit/audit-log';
import type { ContactRow, ConversationListItem, ConversationQuery, ConversationRow, CrmMsgStatus, CrmRepository, IdentityRow, MessageRow } from '../src/modules/crm/crm.repository';
import { crmWidgetRoutes, metaWebhookRoutes } from '../src/modules/crm/crm.routes';
import { CrmService } from '../src/modules/crm/crm.service';

const NOW = new Date('2026-12-10T10:00:00Z');
const admin = { id: 'adm', name: 'Nour', role: 'ADMIN' as const };

export class MemCrm implements CrmRepository {
  contacts = new Map<string, ContactRow & { lastMessageAt?: Date }>();
  identities: IdentityRow[] = [];
  conversations = new Map<string, ConversationRow & { visitorTokenHash?: string }>();
  msgs: MessageRow[] = [];
  notesRows: { id: string; contactId: string; authorId: string; body: string; createdAt: Date }[] = [];
  users: { id: string; email: string; phone: string | null; name: string }[] = [{ id: 'u-sara', email: 'sara@x.test', phone: '+971501112222', name: 'Sara' }];
  private n = 0;
  private t = 0;
  id = (p: string) => `${p}${++this.n}`;
  async findIdentity(channel: CrmChannelName, externalId: string) {
    return this.identities.find((i) => i.channel === channel && i.externalId === externalId) ?? null;
  }
  async createContact(d: Parameters<CrmRepository['createContact']>[0]) {
    const c: ContactRow = { id: this.id('c'), email: null, phone: null, userId: null, locale: null, stage: 'NEW', score: 0, tags: [], createdAt: NOW, ...d } as ContactRow;
    this.contacts.set(c.id, c);
    return c;
  }
  async createIdentity(d: Omit<IdentityRow, 'id'>) {
    const i = { ...d, id: this.id('i') };
    this.identities.push(i);
    return i;
  }
  async getContact(id: string) {
    return this.contacts.get(id) ?? null;
  }
  async updateContact(id: string, d: Partial<ContactRow> & { lastMessageAt?: Date }) {
    const c = Object.assign(this.contacts.get(id)!, d);
    return c;
  }
  async identitiesOf(contactId: string) {
    return this.identities.filter((i) => i.contactId === contactId);
  }
  async getIdentity(id: string) {
    return this.identities.find((i) => i.id === id) ?? null;
  }
  async latestConversation(identityId: string) {
    return [...this.conversations.values()].filter((c) => c.identityId === identityId).sort((a, b) => b.lastMessageAt.getTime() - a.lastMessageAt.getTime())[0] ?? null;
  }
  async createConversation(d: Parameters<CrmRepository['createConversation']>[0]) {
    const c = { ...d, id: this.id('conv'), status: 'OPEN' as const, assigneeId: null, unread: 0, lastMessageAt: NOW, lastInboundAt: null };
    this.conversations.set(c.id, c);
    return c;
  }
  async getConversation(id: string) {
    return this.conversations.get(id) ?? null;
  }
  async conversationByVisitorHash(hash: string) {
    return [...this.conversations.values()].find((c) => c.visitorTokenHash === hash) ?? null;
  }
  async updateConversation(id: string, d: Partial<ConversationRow>) {
    return Object.assign(this.conversations.get(id)!, d);
  }
  async incrementUnread(id: string, at: Date) {
    const c = this.conversations.get(id)!;
    Object.assign(c, { unread: c.unread + 1, lastMessageAt: at, lastInboundAt: at });
  }
  async addMessage(d: Parameters<CrmRepository['addMessage']>[0]) {
    if (d.externalId && this.msgs.some((m) => m.externalId === d.externalId)) return null;
    const m = { ...d, id: this.id('m'), createdAt: d.createdAt ?? new Date(NOW.getTime() + ++this.t) };
    this.msgs.push(m);
    return m;
  }
  async updateMessage(id: string, d: Partial<MessageRow>) {
    Object.assign(this.msgs.find((m) => m.id === id)!, d);
  }
  async setStatusByExternalId(externalId: string, status: CrmMsgStatus, error: string | null) {
    const m = this.msgs.find((x) => x.externalId === externalId && x.direction === 'OUT');
    if (m) Object.assign(m, { status, error });
    return !!m;
  }
  async messages(conversationId: string, opts: { after?: Date } = {}) {
    return this.msgs.filter((m) => m.conversationId === conversationId && (!opts.after || m.createdAt > opts.after));
  }
  async listConversations(q: ConversationQuery) {
    const items: ConversationListItem[] = [...this.conversations.values()]
      .filter((c) => !q.status || c.status === q.status)
      .map((c) => {
        const k = this.contacts.get(c.contactId)!;
        return { ...c, contact: { id: k.id, name: k.name, stage: k.stage, score: k.score }, assigneeName: null, preview: this.msgs.filter((m) => m.conversationId === c.id).at(-1)?.body ?? '' };
      });
    return { items, total: items.length };
  }
  async notes(contactId: string) {
    return this.notesRows.filter((n) => n.contactId === contactId).map((n) => ({ id: n.id, authorName: 'Nour', body: n.body, createdAt: n.createdAt }));
  }
  async addNote(contactId: string, authorId: string, body: string) {
    this.notesRows.push({ id: this.id('n'), contactId, authorId, body, createdAt: NOW });
  }
  async canned() {
    return [];
  }
  async addCanned(title: string, body: string) {
    return { id: 'k1', title, body };
  }
  async deleteCanned() {}
  async userNames(ids: string[]) {
    return new Map(this.users.filter((u) => ids.includes(u.id)).map((u) => [u.id, u.name]));
  }
  async findUserId(email: string | null, phone: string | null) {
    return this.users.find((u) => (email && u.email === email) || (phone && u.phone === phone))?.id ?? null;
  }
  async stageCounts() {
    const out = { NEW: 0, CONTACTED: 0, QUALIFIED: 0, DEMO: 0, ENROLLED: 0, LOST: 0 } as Record<CrmStageName, number>;
    for (const c of this.contacts.values()) out[c.stage]++;
    return out;
  }
  async counts() {
    return { open: [...this.conversations.values()].filter((c) => c.status === 'OPEN').length, unassigned: 0, unread: 0 };
  }
  async firstReplyMinutes() {
    return [3, 10, 30];
  }
}

class FakeChannel implements MessagingChannel {
  sent: { to: string; text?: string; template?: unknown }[] = [];
  fail: ChannelSendError | null = null;
  constructor(
    readonly channel: CrmChannelName,
    readonly configured = true,
  ) {}
  async sendText(to: string, text: string) {
    if (this.fail) throw this.fail;
    this.sent.push({ to, text });
    return { externalId: `x${this.sent.length}` };
  }
  async sendTemplate(to: string, template: { name: string; language: string; params: string[] }) {
    this.sent.push({ to, template });
    return { externalId: 'tpl1' };
  }
}

class Audit implements AuditLog {
  entries: AuditEntry[] = [];
  async record(e: AuditEntry) {
    this.entries.push(e);
  }
  async forEntity() {
    return [];
  }
}

export function buildCrm() {
  const repo = new MemCrm();
  const channels = { WEBSITE: new FakeChannel('WEBSITE'), WHATSAPP: new FakeChannel('WHATSAPP'), MESSENGER: new FakeChannel('MESSENGER'), INSTAGRAM: new FakeChannel('INSTAGRAM', false) };
  const events: { role: string; event: string; payload: unknown }[] = [];
  const realtime: RealtimeBroadcaster = { toUser: () => undefined, toSession: () => undefined, toRole: (role, event, payload) => void events.push({ role, event, payload }) };
  const clock = new FixedClock(NOW);
  const audit = new Audit();
  const crm = new CrmService(repo, channels, realtime, audit, clock, () => {});
  return { repo, channels, events, clock, audit, crm };
}

const wa = (text: string, id = 'wamid.1', from = '971501112222') => ({ channel: 'WHATSAPP' as const, externalUserId: from, name: 'Sara K', text, externalMessageId: id, attachments: [], at: NOW });

describe('Meta webhooks', () => {
  test('WhatsApp text, media caption and button reply become inbound messages; statuses become receipts', () => {
    const r = parseMetaWebhook({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: '1' },
                contacts: [{ wa_id: '971501112222', profile: { name: 'Sara K' } }],
                messages: [
                  { from: '971501112222', id: 'wamid.A', timestamp: '1765360800', type: 'text', text: { body: 'Hi, is Excel still open?' } },
                  { from: '971501112222', id: 'wamid.B', timestamp: '1765360801', type: 'image', image: { caption: 'my receipt' } },
                  { from: '971501112222', id: 'wamid.C', timestamp: '1765360802', type: 'button', button: { text: 'Yes please' } },
                ],
                statuses: [{ id: 'wamid.OUT', status: 'read' }, { id: 'wamid.BAD', status: 'failed', errors: [{ title: 'Re-engagement message', message: 'More than 24 hours' }] }],
              },
            },
          ],
        },
      ],
    });
    expect(r.messages.map((m) => [m.text, m.name, m.attachments])).toEqual([
      ['Hi, is Excel still open?', 'Sara K', []],
      ['my receipt', 'Sara K', [{ type: 'image' }]],
      ['Yes please', 'Sara K', []],
    ]);
    expect(r.messages[0]!.at.toISOString()).toBe('2025-12-10T10:00:00.000Z');
    expect(r.statuses).toEqual([{ externalMessageId: 'wamid.OUT', status: 'read', error: null }, { externalMessageId: 'wamid.BAD', status: 'failed', error: 'More than 24 hours' }]);
  });

  test('Messenger and Instagram messages; echoes of our own replies are ignored', () => {
    const page = parseMetaWebhook({ object: 'page', entry: [{ messaging: [{ sender: { id: 'psid1' }, recipient: { id: 'page' }, timestamp: 1765360800000, message: { mid: 'm1', text: 'Hello' } }, { sender: { id: 'page' }, message: { mid: 'm2', text: 'our reply', is_echo: true } }] }] });
    expect(page.messages).toHaveLength(1);
    expect(page.messages[0]).toMatchObject({ channel: 'MESSENGER', externalUserId: 'psid1', text: 'Hello' });
    const ig = parseMetaWebhook({ object: 'instagram', entry: [{ messaging: [{ sender: { id: 'igsid' }, message: { mid: 'ig1', attachments: [{ type: 'image', payload: { url: 'https://x/y.jpg' } }] } }] }] });
    expect(ig.messages[0]).toMatchObject({ channel: 'INSTAGRAM', text: '', attachments: [{ type: 'image', url: 'https://x/y.jpg' }] });
    expect(parseMetaWebhook({ object: 'user', entry: [] })).toEqual({ messages: [], statuses: [] });
  });

  test('signature check over the raw body', () => {
    const body = '{"a":1}';
    const sig = `sha256=${createHmac('sha256', 'secret').update(body).digest('hex')}`;
    expect(verifyMetaSignature(body, sig, 'secret')).toBe(true);
    expect(verifyMetaSignature(body + ' ', sig, 'secret')).toBe(false);
    expect(verifyMetaSignature(body, sig, 'other')).toBe(false);
    expect(verifyMetaSignature(body, undefined, 'secret')).toBe(false);
  });
});

describe('channel senders', () => {
  test('WhatsApp text and template bodies; Meta errors become readable', async () => {
    const calls: { url: string; body: unknown; auth: string }[] = [];
    const ok = new WhatsAppChannel({ phoneNumberId: 'PN', token: 'tok', version: 'v26.0' }, async (url, init) => {
      calls.push({ url, body: JSON.parse(String(init.body)), auth: (init.headers as Record<string, string>).Authorization! });
      return Response.json({ messages: [{ id: 'wamid.X' }] });
    });
    expect(await ok.sendText('971500000000', 'Hi')).toEqual({ externalId: 'wamid.X' });
    await ok.sendTemplate('971500000000', { name: 'class_reminder', language: 'ar', params: ['Sara', 'Excel'] });
    expect(calls[0]).toMatchObject({ url: 'https://graph.facebook.com/v26.0/PN/messages', auth: 'Bearer tok', body: { messaging_product: 'whatsapp', to: '971500000000', type: 'text', text: { body: 'Hi' } } });
    expect(calls[1]!.body).toMatchObject({ type: 'template', template: { name: 'class_reminder', language: { code: 'ar' }, components: [{ type: 'body', parameters: [{ type: 'text', text: 'Sara' }, { type: 'text', text: 'Excel' }] }] } });
    const bad = new WhatsAppChannel({ phoneNumberId: 'PN', token: 't', version: 'v26.0' }, async () => Response.json({ error: { message: 'Re-engagement message', code: WA_REENGAGEMENT } }, { status: 400 }));
    await expect(bad.sendText('1', 'x')).rejects.toMatchObject({ code: WA_REENGAGEMENT, message: 'Re-engagement message' });
  });

  test('Messenger/Instagram send through /me/messages with the page token', async () => {
    let seen: unknown;
    const ch = new PageMessagingChannel('INSTAGRAM', { token: 'page', version: 'v26.0' }, async (url, init) => ((seen = { url, body: JSON.parse(String(init.body)) }), Response.json({ message_id: 'mid.9' })));
    expect(await ch.sendText('igsid', 'Hello')).toEqual({ externalId: 'mid.9' });
    expect(seen).toEqual({ url: 'https://graph.facebook.com/v26.0/me/messages', body: { recipient: { id: 'igsid' }, messaging_type: 'RESPONSE', message: { text: 'Hello' } } });
  });
});

describe('inbound', () => {
  test('first message creates a contact (linked to the Azza account by phone), identity and conversation; redeliveries are ignored', async () => {
    const { crm, repo, events } = buildCrm();
    const seen: unknown[] = [];
    crm.onInbound(async (e) => void seen.push(e.isNewContact));
    const r = await crm.inbound(wa('Hi'));
    expect(r!.isNewContact).toBe(true);
    expect(r!.contact).toMatchObject({ name: 'Sara K', phone: '+971501112222', userId: 'u-sara', source: 'whatsapp', stage: 'NEW' });
    expect(await crm.inbound(wa('Hi'))).toBeNull();
    await crm.inbound(wa('Still there?', 'wamid.2'));
    expect(repo.conversations.size).toBe(1);
    expect([...repo.conversations.values()][0]).toMatchObject({ unread: 2, lastInboundAt: NOW });
    expect(seen).toEqual([true, false]);
    expect(events.filter((e) => e.event === SOCKET_EVENTS.CRM_MESSAGE && e.role === 'ADMIN')).toHaveLength(2);
  });

  test('a closed conversation reopens on a new message', async () => {
    const { crm, repo } = buildCrm();
    const r = await crm.inbound(wa('Hi'));
    await crm.updateConversation(r!.conversation.id, { status: 'CLOSED' }, admin);
    await crm.inbound(wa('One more question', 'wamid.9'));
    expect(repo.conversations.get(r!.conversation.id)!.status).toBe('OPEN');
  });

  test('delivery receipts update our outgoing messages', async () => {
    const { crm, repo } = buildCrm();
    const r = await crm.inbound(wa('Hi'));
    await crm.reply(r!.conversation.id, 'Hello Sara!', { type: 'AGENT', staff: admin });
    await crm.statusUpdate({ externalMessageId: 'x1', status: 'read', error: null });
    expect(repo.msgs.at(-1)).toMatchObject({ status: 'READ', externalId: 'WHATSAPP:x1' });
  });
});

describe('replies', () => {
  test('agent reply goes out on the channel, clears unread, moves NEW to CONTACTED', async () => {
    const { crm, repo, channels } = buildCrm();
    const r = await crm.inbound(wa('Hi'));
    const m = await crm.reply(r!.conversation.id, 'Hello Sara! Yes, it is open.', { type: 'AGENT', staff: admin });
    expect(channels.WHATSAPP.sent).toEqual([{ to: '971501112222', text: 'Hello Sara! Yes, it is open.' }]);
    expect(m).toMatchObject({ direction: 'OUT', author: 'AGENT', authorName: 'Nour', status: 'SENT' });
    expect(repo.conversations.get(r!.conversation.id)!.unread).toBe(0);
    expect(repo.contacts.get(r!.contact.id)!.stage).toBe('CONTACTED');
  });

  test('WhatsApp: free-form replies only within 24 hours; templates any time', async () => {
    const { crm, clock, channels, audit } = buildCrm();
    const r = await crm.inbound(wa('Hi'));
    clock.set(new Date(NOW.getTime() + 25 * 3_600_000));
    await expect(crm.reply(r!.conversation.id, 'late', { type: 'AGENT', staff: admin })).rejects.toMatchObject({ code: 'WHATSAPP_WINDOW_CLOSED' });
    const m = await crm.sendTemplate(r!.conversation.id, { name: 'follow_up', language: 'ar', params: ['Sara'] }, admin);
    expect(m.status).toBe('SENT');
    expect(channels.WHATSAPP.sent.at(-1)).toMatchObject({ template: { name: 'follow_up' } });
    expect(audit.entries.at(-1)!.action).toBe('CRM_TEMPLATE_SENT');
  });

  test('a failed send is stored with the reason and reported', async () => {
    const { crm, repo, channels } = buildCrm();
    const r = await crm.inbound({ ...wa('Hi'), channel: 'MESSENGER', externalUserId: 'psid' });
    channels.MESSENGER.fail = new ChannelSendError('(#551) This person isn’t available right now.', 551);
    await expect(crm.reply(r!.conversation.id, 'hello', { type: 'AGENT', staff: admin })).rejects.toMatchObject({ code: 'CRM_SEND_FAILED' });
    expect(repo.msgs.at(-1)).toMatchObject({ status: 'FAILED', error: '(#551) This person isn’t available right now.' });
  });

  test('AI replies are labelled Azza AI', async () => {
    const { crm } = buildCrm();
    const r = await crm.inbound({ ...wa('Hi'), channel: 'WEBSITE', externalUserId: 'v1' });
    expect(await crm.reply(r!.conversation.id, 'Hi! How can I help?', { type: 'AI' })).toMatchObject({ author: 'AI', authorName: 'Azza AI' });
  });
});

describe('contacts', () => {
  test('setting an email links the Azza account; changes are audited; notes', async () => {
    const { crm, audit } = buildCrm();
    const r = await crm.inbound({ ...wa('Hi'), channel: 'MESSENGER', externalUserId: 'psid', name: null });
    const after = await crm.updateContact(r!.contact.id, { email: 'SARA@x.test', stage: 'QUALIFIED' }, admin);
    expect(after).toMatchObject({ email: 'sara@x.test', userId: 'u-sara', stage: 'QUALIFIED' });
    expect(audit.entries.at(-1)).toMatchObject({ action: 'CRM_CONTACT_UPDATED', data: { before: { stage: 'NEW' }, after: { stage: 'QUALIFIED' } } });
    expect(await crm.addNote(r!.contact.id, 'Wants the evening batch', admin)).toHaveLength(1);
  });

  test('detail shows the WhatsApp reply window and hides website visitor ids', async () => {
    const { crm } = buildCrm();
    const w = await crm.inbound(wa('Hi'));
    expect((await crm.detail(w!.conversation.id)).conversation.replyWindowEndsAt).toBe('2026-12-11T10:00:00.000Z');
    const site = await crm.inbound({ ...wa('Hi'), channel: 'WEBSITE', externalUserId: 'secret-visitor', externalMessageId: 'w1' });
    const d = await crm.detail(site!.conversation.id);
    expect(d.conversation.replyWindowEndsAt).toBeNull();
    expect(d.contact.identities[0]!.externalId).toBe('');
  });

  test('overview: connected channels, stages, median first reply', async () => {
    const { crm } = buildCrm();
    await crm.inbound(wa('Hi'));
    expect(await crm.overview(admin)).toMatchObject({ channels: { WEBSITE: true, WHATSAPP: true, MESSENGER: true, INSTAGRAM: false }, open: 1, stages: { NEW: 1 }, medianFirstReplyMin: 10 });
  });
});

describe('website widget', () => {
  test('start returns a secret token; the visitor sends and reads with it; staff replies show up', async () => {
    const { crm, repo } = buildCrm();
    const s = await crm.widgetStart({ name: 'Omar', email: 'omar@x.test', text: 'Do you have weekend classes?', locale: 'en', source: '/courses/excel' }, '1.1.1.1');
    expect(s.token.length).toBeGreaterThan(20);
    expect(s.messages).toEqual([{ id: expect.any(String), mine: true, body: 'Do you have weekend classes?', createdAt: expect.any(String) }]);
    const contact = [...repo.contacts.values()][0]!;
    expect(contact).toMatchObject({ name: 'Omar', email: 'omar@x.test', source: 'website:/courses/excel', locale: 'en' });
    await crm.reply(s.conversationId, 'Yes, Saturdays at 10am.', { type: 'AGENT', staff: admin });
    await crm.widgetSend(s.token, 'Great, thanks', '1.1.1.1');
    const read = await crm.widgetMessages(s.token);
    expect(read.messages.map((m) => [m.mine, m.body])).toEqual([
      [true, 'Do you have weekend classes?'],
      [false, 'Yes, Saturdays at 10am.'],
      [true, 'Great, thanks'],
    ]);
    // No staff names or internal fields reach the visitor.
    expect(JSON.stringify(read)).not.toContain('Nour');
    await expect(crm.widgetMessages('wrong-token-wrong-token-xx')).rejects.toMatchObject({ status: 404 });
  });

  test('starting chats is rate-limited per address', async () => {
    const { crm } = buildCrm();
    for (let i = 0; i < 5; i++) await crm.widgetStart({ text: 'hi' }, '2.2.2.2');
    await expect(crm.widgetStart({ text: 'hi' }, '2.2.2.2')).rejects.toMatchObject({ status: 429 });
    await crm.widgetStart({ text: 'hi' }, '3.3.3.3');
  });
});

describe('routes', () => {
  test('Meta webhook: handshake, signature required, deliveries stored', async () => {
    const { crm, repo } = buildCrm();
    const app = new Hono().route('/meta', metaWebhookRoutes(crm, { appSecret: 'app-secret', verifyToken: 'verify-me' }));
    expect(await (await app.request('/meta?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345')).text()).toBe('12345');
    expect((await app.request('/meta?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=1')).status).toBe(403);
    const body = JSON.stringify({ object: 'page', entry: [{ messaging: [{ sender: { id: 'psid7' }, message: { mid: 'mm1', text: 'Hi from Messenger' } }] }] });
    expect((await app.request('/meta', { method: 'POST', body, headers: { 'X-Hub-Signature-256': 'sha256=bad' } })).status).toBe(401);
    const sig = `sha256=${createHmac('sha256', 'app-secret').update(body).digest('hex')}`;
    const ok = await app.request('/meta', { method: 'POST', body, headers: { 'X-Hub-Signature-256': sig } });
    expect(ok.status).toBe(200);
    expect(repo.msgs[0]).toMatchObject({ body: 'Hi from Messenger', externalId: 'MESSENGER:mm1' });
    // Not configured: refuse deliveries.
    const off = new Hono().route('/meta', metaWebhookRoutes(crm, {}));
    expect((await off.request('/meta', { method: 'POST', body })).status).toBe(503);
  });

  test('widget routes: start, send with the token header, read', async () => {
    const { crm } = buildCrm();
    const app = new Hono<AppEnv>();
    app.onError(errorHandler);
    app.route('/w', crmWidgetRoutes(crm));
    const start = await app.request('/w/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'Hello' }) });
    expect(start.status).toBe(201);
    const { token } = (await start.json()) as { token: string };
    const send = await app.request('/w/messages', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Chat-Token': token }, body: JSON.stringify({ text: 'Anyone?' }) });
    expect(send.status).toBe(200);
    const read = await app.request('/w/messages', { headers: { 'X-Chat-Token': token } });
    expect(((await read.json()) as { messages: unknown[] }).messages).toHaveLength(2);
    expect((await app.request('/w/messages', { headers: { 'X-Chat-Token': 'x' } })).status).toBe(404);
  });
});
