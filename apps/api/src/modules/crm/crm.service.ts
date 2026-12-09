import { createHash, randomBytes } from 'node:crypto';
import {
  SOCKET_EVENTS,
  type CrmChannelName,
  type CrmContactView,
  type CrmConversationDetail,
  type CrmConversationRow,
  type CrmMessageView,
  type CrmOverview,
  type CrmStageName,
} from '@azza/shared';
import { AppError, BusinessRuleError, NotFoundError } from '../../core/errors';
import type { Clock, InboundMessage, MessagingChannel, RealtimeBroadcaster, StatusUpdate } from '../../core/ports';
import { ChannelSendError, WA_REENGAGEMENT } from '../../infrastructure/messaging/meta';
import type { AuditLog } from '../audit/audit-log';
import { SlidingWindowLimiter } from '../conversations/throttles';
import type { ContactRow, ConversationListItem, ConversationRow, CrmAuthorName, CrmRepository, MessageRow } from './crm.repository';

const WA_WINDOW_MS = 24 * 3_600_000;
const PAGE_SIZE = 30;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

type Staff = { id: string; name: string; role: 'STUDENT' | 'TEACHER' | 'ADMIN' };

/** What a listener (the AI agent) learns about each new inbound message. */
export interface InboundEvent {
  conversation: ConversationRow;
  contact: ContactRow;
  message: MessageRow;
  isNewContact: boolean;
}
export type InboundListener = (e: InboundEvent) => Promise<unknown>;

const STATUS_MAP: Record<string, MessageRow['status']> = { sent: 'SENT', delivered: 'DELIVERED', read: 'READ', played: 'READ', failed: 'FAILED' };

/**
 * The CRM inbox: one contact per person across website chat, WhatsApp, Messenger and Instagram; conversations, replies
 * (WhatsApp's 24-hour rule enforced, templates outside it), pipeline stage, notes and saved replies. Admins get live
 * updates over Socket.IO (`crm:message`, `crm:conversation`).
 */
export class CrmService {
  private readonly listeners: InboundListener[] = [];
  private readonly widgetStarts = new SlidingWindowLimiter(5, 60 * 60_000);
  private readonly widgetSends = new SlidingWindowLimiter(30, 10 * 60_000);

  constructor(
    private readonly repo: CrmRepository,
    private readonly channels: Record<CrmChannelName, MessagingChannel>,
    private readonly realtime: RealtimeBroadcaster,
    private readonly audit: AuditLog,
    private readonly clock: Clock,
    private readonly log: (m: string, e?: unknown) => void = (m, e) => (e ? console.error(m, e) : console.info(m)),
  ) {}

  /** The AI agent (phase 6) and others subscribe to new inbound messages. */
  onInbound(listener: InboundListener) {
    this.listeners.push(listener);
  }

  private agentConfigured: () => Promise<boolean> = async () => false;
  /** The agent tells the overview whether it has a model to work with. */
  setAgentStatus(configured: () => Promise<boolean>) {
    this.agentConfigured = configured;
  }

  // ───────── inbound ─────────

  /** Stores a contact's message (deduped by channel message id) and tells staff. Returns null for a redelivery. */
  async inbound(m: InboundMessage, extra: { source?: string; email?: string; locale?: string; visitorTokenHash?: string } = {}): Promise<InboundEvent | null> {
    let identity = await this.repo.findIdentity(m.channel, m.externalUserId);
    let isNewContact = false;
    if (!identity) {
      const phone = m.channel === 'WHATSAPP' ? `+${m.externalUserId.replace(/^\+/, '')}` : null;
      const email = extra.email?.toLowerCase() ?? null;
      const contact = await this.repo.createContact({
        name: m.name?.trim() || '',
        source: extra.source || m.channel.toLowerCase(),
        email,
        phone,
        locale: extra.locale ?? null,
        userId: await this.repo.findUserId(email, phone),
      });
      identity = await this.repo.createIdentity({ contactId: contact.id, channel: m.channel, externalId: m.externalUserId, displayName: m.name });
      isNewContact = true;
    }
    let conversation = await this.repo.latestConversation(identity.id);
    if (!conversation) {
      conversation = await this.repo.createConversation({ contactId: identity.contactId, identityId: identity.id, channel: m.channel, visitorTokenHash: extra.visitorTokenHash });
    }
    const message = await this.repo.addMessage({
      conversationId: conversation.id,
      direction: 'IN',
      author: 'CONTACT',
      authorId: null,
      body: m.text.slice(0, 8000),
      attachments: m.attachments,
      externalId: m.externalMessageId ? `${m.channel}:${m.externalMessageId}` : null,
      status: 'RECEIVED',
      error: null,
      createdAt: m.at,
    });
    if (!message) return null;
    await this.repo.incrementUnread(conversation.id, m.at);
    if (conversation.status !== 'OPEN') conversation = await this.repo.updateConversation(conversation.id, { status: 'OPEN' });
    else conversation = (await this.repo.getConversation(conversation.id))!;
    let contact = (await this.repo.getContact(identity.contactId))!;
    contact = await this.repo.updateContact(contact.id, { lastMessageAt: m.at, ...(!contact.name && m.name && { name: m.name }) });
    await this.broadcast(conversation, message);
    const event: InboundEvent = { conversation, contact, message, isNewContact };
    for (const l of this.listeners) await l(event).catch((e) => this.log('[crm] inbound listener failed', e));
    return event;
  }

  /** WhatsApp delivery receipts. */
  async statusUpdate(s: StatusUpdate) {
    const status = STATUS_MAP[s.status];
    if (status) await this.repo.setStatusByExternalId(`WHATSAPP:${s.externalMessageId}`, status, s.error);
  }

  // ───────── website widget (public) ─────────

  async widgetStart(input: { name?: string; email?: string; text: string; locale?: 'ar' | 'en'; source?: string }, ip: string) {
    if (!this.widgetStarts.tryHit(ip, this.clock.now().getTime())) throw new AppError('Too many chats started. Try again later.', 429, 'RATE_LIMITED');
    const token = randomBytes(24).toString('base64url');
    const visitorId = randomBytes(12).toString('hex');
    const r = await this.inbound(
      { channel: 'WEBSITE', externalUserId: visitorId, name: input.name ?? null, text: input.text, externalMessageId: randomBytes(12).toString('hex'), attachments: [], at: this.clock.now() },
      { source: input.source ? `website:${input.source}` : 'website', email: input.email, locale: input.locale, visitorTokenHash: sha256(token) },
    );
    return { token, conversationId: r!.conversation.id, messages: (await this.repo.messages(r!.conversation.id)).map((x) => this.visitorView(x)) };
  }

  async widgetSend(token: string, text: string, ip: string) {
    const c = await this.visitorConversation(token);
    if (!this.widgetSends.tryHit(`${ip}:${c.id}`, this.clock.now().getTime())) throw new AppError('You are sending messages too fast.', 429, 'RATE_LIMITED');
    const identity = (await this.repo.getIdentity(c.identityId))!;
    await this.inbound({ channel: 'WEBSITE', externalUserId: identity.externalId, name: null, text, externalMessageId: randomBytes(12).toString('hex'), attachments: [], at: this.clock.now() });
    return { ok: true };
  }

  async widgetMessages(token: string, after?: Date) {
    const c = await this.visitorConversation(token);
    return { status: c.status, messages: (await this.repo.messages(c.id, { after, limit: 100 })).map((x) => this.visitorView(x)) };
  }

  private async visitorConversation(token: string) {
    const c = token.length >= 20 ? await this.repo.conversationByVisitorHash(sha256(token)) : null;
    if (!c) throw new NotFoundError('Chat');
    return c;
  }

  /** What the visitor sees: their messages and replies signed "Azza" (no staff names, no internal state). */
  private visitorView(m: MessageRow) {
    return { id: m.id, mine: m.direction === 'IN', body: m.body, createdAt: m.createdAt.toISOString() };
  }

  // ───────── staff ─────────

  async overview(viewer: Staff): Promise<CrmOverview> {
    const since = new Date(this.clock.now().getTime() - 30 * 86_400_000);
    const [counts, stages, minutes, ai, configured] = await Promise.all([this.repo.counts(viewer.id), this.repo.stageCounts(), this.repo.firstReplyMinutes(since), this.repo.agentStats(since), this.agentConfigured()]);
    const sorted = minutes.sort((a, b) => a - b);
    return {
      channels: { WEBSITE: true, WHATSAPP: this.channels.WHATSAPP.configured, MESSENGER: this.channels.MESSENGER.configured, INSTAGRAM: this.channels.INSTAGRAM.configured },
      ...counts,
      stages,
      medianFirstReplyMin: sorted.length ? Math.round(sorted[Math.floor(sorted.length / 2)]!) : null,
      ai: { configured, replies: ai.aiReplies, handoffs: ai.handoffs, aiOnlyConversations: ai.aiOnlyConversations, enrolledWithAi: ai.enrolledWithAi },
    };
  }

  async list(q: { status?: ConversationRow['status']; channel?: CrmChannelName; assignee?: string; stage?: CrmStageName; q?: string; page: number }, viewer: Staff) {
    const r = await this.repo.listConversations({ ...q, skip: (q.page - 1) * PAGE_SIZE, take: PAGE_SIZE }, viewer.id);
    return { items: r.items.map(rowView), total: r.total, page: q.page, pageSize: PAGE_SIZE };
  }

  async detail(id: string): Promise<CrmConversationDetail> {
    const c = await this.conversation(id);
    const [contact, messages, notes, identities] = await Promise.all([this.repo.getContact(c.contactId), this.repo.messages(c.id), this.repo.notes(c.contactId), this.repo.identitiesOf(c.contactId)]);
    const names = await this.repo.userNames([...messages.map((m) => m.authorId), c.assigneeId, contact?.userId].filter((v): v is string => !!v));
    const last = messages.at(-1);
    return {
      conversation: {
        ...rowView({ ...c, contact: { id: contact!.id, name: contact!.name, stage: contact!.stage, score: contact!.score }, assigneeName: c.assigneeId ? (names.get(c.assigneeId) ?? null) : null, preview: last?.body.slice(0, 140) ?? '' }),
        replyWindowEndsAt: c.channel === 'WHATSAPP' ? (c.lastInboundAt ? new Date(c.lastInboundAt.getTime() + WA_WINDOW_MS).toISOString() : new Date(0).toISOString()) : null,
        aiPaused: c.aiPaused,
        handoffReason: c.handoffReason,
        aiDraft: c.aiDraft,
      },
      contact: contactView(contact!, identities, contact!.userId ? (names.get(contact!.userId) ?? null) : null),
      messages: messages.map((m) => messageView(m, m.authorId ? (names.get(m.authorId) ?? null) : null)),
      notes: notes.map((n) => ({ ...n, createdAt: n.createdAt.toISOString() })),
    };
  }

  /** Opening a conversation marks it read. */
  async markRead(id: string) {
    const c = await this.conversation(id);
    if (c.unread) await this.repo.updateConversation(id, { unread: 0 });
  }

  /** A staff (or AI) reply on the conversation's channel. WhatsApp: free-form only within 24 hours of the contact's last message. */
  async reply(id: string, body: string, author: { type: 'AGENT'; staff: Staff } | { type: 'AI' }): Promise<CrmMessageView> {
    const c = await this.conversation(id);
    const now = this.clock.now();
    if (c.channel === 'WHATSAPP' && (!c.lastInboundAt || now.getTime() - c.lastInboundAt.getTime() > WA_WINDOW_MS)) {
      throw new BusinessRuleError('More than 24 hours since they last wrote on WhatsApp: send an approved template instead', 'WHATSAPP_WINDOW_CLOSED');
    }
    return this.send(c, author, body, (to) => this.channels[c.channel].sendText(to, body));
  }

  async sendTemplate(id: string, template: { name: string; language: string; params: string[] }, staff: Staff): Promise<CrmMessageView> {
    const c = await this.conversation(id);
    const ch = this.channels[c.channel];
    if (c.channel !== 'WHATSAPP' || !ch.sendTemplate) throw new BusinessRuleError('Templates are for WhatsApp conversations', 'VALIDATION');
    const body = `[${template.name}] ${template.params.join(' · ')}`.trim();
    const msg = await this.send(c, { type: 'AGENT', staff }, body, (to) => ch.sendTemplate!(to, template));
    await this.audit.record({ actorId: staff.id, action: 'CRM_TEMPLATE_SENT', entityType: 'CrmConversation', entityId: id, data: { template: template.name, language: template.language } });
    return msg;
  }

  private async send(c: ConversationRow, author: { type: 'AGENT'; staff: Staff } | { type: 'AI' }, body: string, deliver: (to: string) => Promise<{ externalId: string | null }>) {
    const identity = await this.repo.getIdentity(c.identityId);
    if (!identity) throw new NotFoundError('Contact address');
    const authorName: CrmAuthorName = author.type;
    const msg = (await this.repo.addMessage({ conversationId: c.id, direction: 'OUT', author: authorName, authorId: author.type === 'AGENT' ? author.staff.id : null, body, attachments: [], externalId: null, status: 'QUEUED', error: null }))!;
    let final: MessageRow;
    try {
      const r = await deliver(identity.externalId);
      const externalId = r.externalId ? `${c.channel}:${r.externalId}` : null;
      await this.repo.updateMessage(msg.id, { status: 'SENT', externalId });
      final = { ...msg, status: 'SENT', externalId };
    } catch (e) {
      const message = e instanceof ChannelSendError ? (e.code === WA_REENGAGEMENT ? 'WhatsApp only allows a template now (24-hour window closed)' : e.message) : 'Sending failed';
      if (!(e instanceof ChannelSendError)) this.log('[crm] send failed', e);
      await this.repo.updateMessage(msg.id, { status: 'FAILED', error: message });
      final = { ...msg, status: 'FAILED', error: message };
    }
    const now = this.clock.now();
    // A person replying uses up (or overrides) the agent's draft.
    const updated = await this.repo.updateConversation(c.id, { lastMessageAt: now, unread: 0, ...(author.type === 'AGENT' && { aiDraft: null }) });
    const contact = await this.repo.getContact(c.contactId);
    // First reply moves a new lead along the pipeline.
    if (contact?.stage === 'NEW' && final.status !== 'FAILED') await this.repo.updateContact(contact.id, { stage: 'CONTACTED' });
    await this.broadcast(updated, final, author.type === 'AGENT' ? author.staff.name : null);
    if (final.status === 'FAILED') throw new BusinessRuleError(final.error ?? 'Sending failed', 'CRM_SEND_FAILED', { message: messageView(final, null) });
    return messageView(final, author.type === 'AGENT' ? author.staff.name : null);
  }

  async updateConversation(id: string, patch: { status?: ConversationRow['status']; assigneeId?: string | null }, staff: Staff) {
    await this.conversation(id);
    const updated = await this.repo.updateConversation(id, { ...(patch.status && { status: patch.status }), ...(patch.assigneeId !== undefined && { assigneeId: patch.assigneeId }) });
    await this.audit.record({ actorId: staff.id, action: 'CRM_CONVERSATION_UPDATED', entityType: 'CrmConversation', entityId: id, data: patch });
    this.realtime.toRole('ADMIN', SOCKET_EVENTS.CRM_CONVERSATION, { conversationId: id, status: updated.status, assigneeId: updated.assigneeId });
    return this.detail(id);
  }

  async updateContact(contactId: string, patch: Partial<Pick<ContactRow, 'name' | 'email' | 'phone' | 'stage' | 'score' | 'tags' | 'userId'>>, staff: Staff | null) {
    const before = await this.repo.getContact(contactId);
    if (!before) throw new NotFoundError('Contact', contactId);
    const beforeAudit = pickAudit(before);
    const data = { ...patch, ...(patch.email !== undefined && { email: patch.email?.toLowerCase() ?? null }) };
    // A new email or phone may match an Azza account.
    if (!before.userId && patch.userId === undefined && (patch.email || patch.phone)) {
      const userId = await this.repo.findUserId(data.email ?? before.email, data.phone ?? before.phone);
      if (userId) data.userId = userId;
    }
    const after = await this.repo.updateContact(contactId, data);
    if (staff) await this.audit.record({ actorId: staff.id, action: 'CRM_CONTACT_UPDATED', entityType: 'CrmContact', entityId: contactId, data: { before: beforeAudit, after: pickAudit(after) } });
    return after;
  }

  async addNote(contactId: string, body: string, staff: Staff) {
    if (!(await this.repo.getContact(contactId))) throw new NotFoundError('Contact', contactId);
    await this.repo.addNote(contactId, staff.id, body);
    return this.repo.notes(contactId);
  }

  canned() {
    return this.repo.canned();
  }
  addCanned(title: string, body: string, staff: Staff) {
    return this.repo.addCanned(title, body, staff.id);
  }
  deleteCanned(id: string) {
    return this.repo.deleteCanned(id);
  }

  private async conversation(id: string) {
    const c = await this.repo.getConversation(id);
    if (!c) throw new NotFoundError('Conversation', id);
    return c;
  }

  private async broadcast(c: ConversationRow, m: MessageRow, authorName: string | null = null) {
    const contact = await this.repo.getContact(c.contactId);
    this.realtime.toRole('ADMIN', SOCKET_EVENTS.CRM_MESSAGE, {
      conversationId: c.id,
      message: messageView(m, authorName),
      conversation: rowView({ ...c, contact: { id: c.contactId, name: contact?.name ?? '', stage: contact?.stage ?? 'NEW', score: contact?.score ?? 0 }, assigneeName: null, preview: m.body.slice(0, 140) }),
    });
  }
}

const pickAudit = (c: ContactRow) => ({ name: c.name, email: c.email, phone: c.phone, stage: c.stage, score: c.score, userId: c.userId });

function rowView(r: ConversationListItem): CrmConversationRow {
  return { id: r.id, channel: r.channel, status: r.status, unread: r.unread, assigneeId: r.assigneeId, assigneeName: r.assigneeName, lastMessageAt: r.lastMessageAt.toISOString(), preview: r.preview, contact: r.contact };
}

export function messageView(m: MessageRow, authorName: string | null): CrmMessageView {
  return { id: m.id, direction: m.direction, author: m.author, authorName: m.author === 'AI' ? 'Azza AI' : authorName, body: m.body, attachments: m.attachments, status: m.status, error: m.error, createdAt: m.createdAt.toISOString() };
}

function contactView(c: ContactRow, identities: { channel: CrmChannelName; externalId: string; displayName: string | null }[], userName: string | null): CrmContactView {
  return {
    id: c.id,
    name: c.name,
    email: c.email,
    phone: c.phone,
    userId: c.userId,
    userName,
    stage: c.stage,
    source: c.source,
    score: c.score,
    tags: c.tags,
    // Website visitor ids are random and meaningless to staff.
    identities: identities.map((i) => ({ channel: i.channel, externalId: i.channel === 'WEBSITE' ? '' : i.externalId, displayName: i.displayName })),
    createdAt: c.createdAt.toISOString(),
  };
}
