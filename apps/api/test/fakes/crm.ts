import type { CrmChannelName, CrmStageName } from '@azza/shared';
import type { MessagingChannel, RealtimeBroadcaster } from '../../src/core/ports';
import { FixedClock } from '../../src/infrastructure/clock';
import type { ChannelSendError } from '../../src/infrastructure/messaging/meta';
import type { AuditEntry, AuditLog } from '../../src/modules/audit/audit-log';
import type { ContactRow, ConversationListItem, ConversationQuery, ConversationRow, CrmMsgStatus, CrmRepository, IdentityRow, MessageRow } from '../../src/modules/crm/crm.repository';
import { CrmService } from '../../src/modules/crm/crm.service';

export const CRM_NOW = new Date('2026-12-10T10:00:00Z');
const NOW = CRM_NOW;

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
    const c = { ...d, id: this.id('conv'), status: 'OPEN' as const, assigneeId: null, unread: 0, lastMessageAt: NOW, lastInboundAt: null, aiPaused: false, handoffReason: null, aiDraft: null };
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
  async aiRepliesSince(conversationId: string, since: Date) {
    return this.msgs.filter((m) => m.conversationId === conversationId && m.author === 'AI' && m.createdAt >= since).length;
  }
  async agentStats() {
    return { aiReplies: this.msgs.filter((m) => m.author === 'AI').length, handoffs: [...this.conversations.values()].filter((c) => c.handoffReason).length, aiOnlyConversations: 0, enrolledWithAi: 0 };
  }
}

export class FakeChannel implements MessagingChannel {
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

export class Audit implements AuditLog {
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

