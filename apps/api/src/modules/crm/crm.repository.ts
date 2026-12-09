import type { CrmChannelName, CrmStageName, CrmStatusName } from '@azza/shared';
import { Prisma } from '../../generated/prisma/client';
import type { Db } from '../../infrastructure/db';

export type CrmAuthorName = 'CONTACT' | 'AGENT' | 'AI' | 'SYSTEM';
export type CrmMsgStatus = 'RECEIVED' | 'QUEUED' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED';

export interface ContactRow {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  userId: string | null;
  stage: CrmStageName;
  source: string;
  score: number;
  tags: string[];
  locale: string | null;
  createdAt: Date;
}

export interface IdentityRow {
  id: string;
  contactId: string;
  channel: CrmChannelName;
  externalId: string;
  displayName: string | null;
}

export interface ConversationRow {
  id: string;
  contactId: string;
  identityId: string;
  channel: CrmChannelName;
  status: CrmStatusName;
  assigneeId: string | null;
  unread: number;
  lastMessageAt: Date;
  lastInboundAt: Date | null;
  aiPaused: boolean;
  handoffReason: string | null;
  aiDraft: string | null;
}

export interface MessageRow {
  id: string;
  conversationId: string;
  direction: 'IN' | 'OUT';
  author: CrmAuthorName;
  authorId: string | null;
  body: string;
  attachments: { type: string; url?: string; name?: string }[];
  externalId: string | null;
  status: CrmMsgStatus;
  error: string | null;
  createdAt: Date;
}

export interface ConversationListItem extends ConversationRow {
  contact: Pick<ContactRow, 'id' | 'name' | 'stage' | 'score'>;
  assigneeName: string | null;
  preview: string;
}

export interface ConversationQuery {
  status?: CrmStatusName;
  channel?: CrmChannelName;
  assignee?: string;
  stage?: CrmStageName;
  q?: string;
  skip: number;
  take: number;
}

export interface CrmRepository {
  findIdentity(channel: CrmChannelName, externalId: string): Promise<IdentityRow | null>;
  createContact(data: Pick<ContactRow, 'name' | 'source'> & Partial<Pick<ContactRow, 'email' | 'phone' | 'locale' | 'userId'>>): Promise<ContactRow>;
  createIdentity(data: Omit<IdentityRow, 'id'>): Promise<IdentityRow>;
  getContact(id: string): Promise<ContactRow | null>;
  updateContact(id: string, data: Partial<Omit<ContactRow, 'id' | 'createdAt'>> & { lastMessageAt?: Date }): Promise<ContactRow>;
  identitiesOf(contactId: string): Promise<IdentityRow[]>;
  getIdentity(id: string): Promise<IdentityRow | null>;
  /** The identity's most recent conversation (any status). */
  latestConversation(identityId: string): Promise<ConversationRow | null>;
  createConversation(data: Pick<ConversationRow, 'contactId' | 'identityId' | 'channel'> & { visitorTokenHash?: string }): Promise<ConversationRow>;
  getConversation(id: string): Promise<ConversationRow | null>;
  conversationByVisitorHash(hash: string): Promise<ConversationRow | null>;
  updateConversation(id: string, data: Partial<Pick<ConversationRow, 'status' | 'assigneeId' | 'unread' | 'lastMessageAt' | 'lastInboundAt' | 'aiPaused' | 'handoffReason' | 'aiDraft'>>): Promise<ConversationRow>;
  incrementUnread(id: string, at: Date): Promise<void>;
  /** null when a message with this externalId already exists (webhook redelivery). */
  addMessage(data: Omit<MessageRow, 'id' | 'createdAt'> & { createdAt?: Date }): Promise<MessageRow | null>;
  updateMessage(id: string, data: Partial<Pick<MessageRow, 'externalId' | 'status' | 'error'>>): Promise<void>;
  setStatusByExternalId(externalId: string, status: CrmMsgStatus, error: string | null): Promise<boolean>;
  messages(conversationId: string, opts?: { after?: Date; limit?: number }): Promise<MessageRow[]>;
  listConversations(q: ConversationQuery, viewerId: string): Promise<{ items: ConversationListItem[]; total: number }>;
  notes(contactId: string): Promise<{ id: string; authorName: string; body: string; createdAt: Date }[]>;
  addNote(contactId: string, authorId: string, body: string): Promise<void>;
  canned(): Promise<{ id: string; title: string; body: string }[]>;
  addCanned(title: string, body: string, by: string): Promise<{ id: string; title: string; body: string }>;
  deleteCanned(id: string): Promise<void>;
  userNames(ids: string[]): Promise<Map<string, string>>;
  findUserId(email: string | null, phone: string | null): Promise<string | null>;
  stageCounts(): Promise<Record<CrmStageName, number>>;
  counts(viewerId: string): Promise<{ open: number; unassigned: number; unread: number }>;
  /** Minutes from each conversation's first inbound message to the first reply after it (last 30 days). */
  firstReplyMinutes(since: Date): Promise<number[]>;
  /** AI replies in a conversation since a moment (the agent's per-hour cap). */
  aiRepliesSince(conversationId: string, since: Date): Promise<number>;
  agentStats(since: Date): Promise<{ aiReplies: number; handoffs: number; aiOnlyConversations: number; enrolledWithAi: number }>;
}

const STAGES: CrmStageName[] = ['NEW', 'CONTACTED', 'QUALIFIED', 'DEMO', 'ENROLLED', 'LOST'];
const asMsg = (r: Omit<MessageRow, 'attachments'> & { attachments: unknown }): MessageRow => ({ ...r, attachments: Array.isArray(r.attachments) ? (r.attachments as MessageRow['attachments']) : [] });

export class PrismaCrmRepository implements CrmRepository {
  constructor(private readonly db: Db) {}

  findIdentity(channel: CrmChannelName, externalId: string) {
    return this.db.crmIdentity.findUnique({ where: { channel_externalId: { channel, externalId } } });
  }
  createContact(data: Parameters<CrmRepository['createContact']>[0]) {
    return this.db.crmContact.create({ data, omit: { updatedAt: true, lastMessageAt: true } });
  }
  createIdentity(data: Omit<IdentityRow, 'id'>) {
    return this.db.crmIdentity.create({ data });
  }
  getContact(id: string) {
    return this.db.crmContact.findUnique({ where: { id }, omit: { updatedAt: true, lastMessageAt: true } });
  }
  updateContact(id: string, data: Parameters<CrmRepository['updateContact']>[1]) {
    return this.db.crmContact.update({ where: { id }, data, omit: { updatedAt: true, lastMessageAt: true } });
  }
  identitiesOf(contactId: string) {
    return this.db.crmIdentity.findMany({ where: { contactId } });
  }
  getIdentity(id: string) {
    return this.db.crmIdentity.findUnique({ where: { id } });
  }
  latestConversation(identityId: string) {
    return this.db.crmConversation.findFirst({ where: { identityId }, orderBy: { lastMessageAt: 'desc' }, omit: { visitorTokenHash: true, createdAt: true, updatedAt: true } });
  }
  createConversation(data: Parameters<CrmRepository['createConversation']>[0]) {
    return this.db.crmConversation.create({ data, omit: { visitorTokenHash: true, createdAt: true, updatedAt: true } });
  }
  getConversation(id: string) {
    return this.db.crmConversation.findUnique({ where: { id }, omit: { visitorTokenHash: true, createdAt: true, updatedAt: true } });
  }
  conversationByVisitorHash(hash: string) {
    return this.db.crmConversation.findUnique({ where: { visitorTokenHash: hash }, omit: { visitorTokenHash: true, createdAt: true, updatedAt: true } });
  }
  updateConversation(id: string, data: Parameters<CrmRepository['updateConversation']>[1]) {
    return this.db.crmConversation.update({ where: { id }, data, omit: { visitorTokenHash: true, createdAt: true, updatedAt: true } });
  }
  async incrementUnread(id: string, at: Date) {
    await this.db.crmConversation.update({ where: { id }, data: { unread: { increment: 1 }, lastMessageAt: at, lastInboundAt: at } });
  }
  async addMessage(data: Parameters<CrmRepository['addMessage']>[0]) {
    try {
      return asMsg(await this.db.crmMessage.create({ data: { ...data, attachments: data.attachments as object[] } }));
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return null;
      throw e;
    }
  }
  async updateMessage(id: string, data: Parameters<CrmRepository['updateMessage']>[1]) {
    await this.db.crmMessage.update({ where: { id }, data });
  }
  async setStatusByExternalId(externalId: string, status: CrmMsgStatus, error: string | null) {
    const r = await this.db.crmMessage.updateMany({ where: { externalId, direction: 'OUT' }, data: { status, error } });
    return r.count > 0;
  }
  async messages(conversationId: string, opts: { after?: Date; limit?: number } = {}) {
    const rows = await this.db.crmMessage.findMany({ where: { conversationId, ...(opts.after && { createdAt: { gt: opts.after } }) }, orderBy: { createdAt: 'desc' }, take: opts.limit ?? 200 });
    return rows.reverse().map(asMsg);
  }
  async listConversations(q: ConversationQuery, viewerId: string) {
    const where: Prisma.CrmConversationWhereInput = {
      ...(q.status && { status: q.status }),
      ...(q.channel && { channel: q.channel }),
      ...(q.assignee === 'me' ? { assigneeId: viewerId } : q.assignee === 'none' ? { assigneeId: null } : q.assignee ? { assigneeId: q.assignee } : {}),
      ...((q.stage || q.q) && {
        contact: {
          ...(q.stage && { stage: q.stage }),
          ...(q.q && { OR: [{ name: { contains: q.q, mode: 'insensitive' as const } }, { email: { contains: q.q, mode: 'insensitive' as const } }, { phone: { contains: q.q } }] }),
        },
      }),
    };
    const [rows, total] = await Promise.all([
      this.db.crmConversation.findMany({
        where,
        orderBy: { lastMessageAt: 'desc' },
        skip: q.skip,
        take: q.take,
        omit: { visitorTokenHash: true, createdAt: true, updatedAt: true },
        include: { contact: { select: { id: true, name: true, stage: true, score: true } }, messages: { orderBy: { createdAt: 'desc' }, take: 1, select: { body: true, attachments: true } } },
      }),
      this.db.crmConversation.count({ where }),
    ]);
    const names = await this.userNames(rows.map((r) => r.assigneeId).filter((v): v is string => !!v));
    return {
      items: rows.map(({ messages, ...r }) => ({ ...r, assigneeName: r.assigneeId ? (names.get(r.assigneeId) ?? null) : null, preview: (messages[0]?.body || (Array.isArray(messages[0]?.attachments) && (messages[0]!.attachments as unknown[]).length ? '📎' : '')).slice(0, 140) })),
      total,
    };
  }
  async notes(contactId: string) {
    const rows = await this.db.crmNote.findMany({ where: { contactId }, orderBy: { createdAt: 'desc' }, take: 50 });
    const names = await this.userNames(rows.map((r) => r.authorId));
    return rows.map((r) => ({ id: r.id, authorName: names.get(r.authorId) ?? (r.authorId === 'crm-agent' ? 'Azza AI' : ''), body: r.body, createdAt: r.createdAt }));
  }
  async addNote(contactId: string, authorId: string, body: string) {
    await this.db.crmNote.create({ data: { contactId, authorId, body } });
  }
  canned() {
    return this.db.crmCannedReply.findMany({ orderBy: { title: 'asc' }, select: { id: true, title: true, body: true } });
  }
  addCanned(title: string, body: string, by: string) {
    return this.db.crmCannedReply.create({ data: { title, body, createdById: by }, select: { id: true, title: true, body: true } });
  }
  async deleteCanned(id: string) {
    await this.db.crmCannedReply.deleteMany({ where: { id } });
  }
  async userNames(ids: string[]) {
    if (!ids.length) return new Map<string, string>();
    const users = await this.db.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true } });
    return new Map(users.map((u) => [u.id, u.name]));
  }
  async findUserId(email: string | null, phone: string | null) {
    if (!email && !phone) return null;
    const u = await this.db.user.findFirst({ where: { OR: [...(email ? [{ email: email.toLowerCase() }] : []), ...(phone ? [{ phone }] : [])] }, select: { id: true } });
    return u?.id ?? null;
  }
  async stageCounts() {
    const rows = await this.db.crmContact.groupBy({ by: ['stage'], _count: true });
    const out = Object.fromEntries(STAGES.map((s) => [s, 0])) as Record<CrmStageName, number>;
    for (const r of rows) out[r.stage] = r._count;
    return out;
  }
  async counts(viewerId: string) {
    const [open, unassigned, unread] = await Promise.all([
      this.db.crmConversation.count({ where: { status: 'OPEN' } }),
      this.db.crmConversation.count({ where: { status: { not: 'CLOSED' }, assigneeId: null } }),
      this.db.crmConversation.aggregate({ where: { status: { not: 'CLOSED' }, OR: [{ assigneeId: viewerId }, { assigneeId: null }] }, _sum: { unread: true } }),
    ]);
    return { open, unassigned, unread: unread._sum.unread ?? 0 };
  }
  aiRepliesSince(conversationId: string, since: Date) {
    return this.db.crmMessage.count({ where: { conversationId, author: 'AI', createdAt: { gte: since } } });
  }
  async agentStats(since: Date) {
    const [aiReplies, handoffs, aiOnly, enrolled] = await Promise.all([
      this.db.crmMessage.count({ where: { author: 'AI', createdAt: { gte: since } } }),
      this.db.crmConversation.count({ where: { handoffReason: { not: null }, updatedAt: { gte: since } } }),
      this.db.crmConversation.count({ where: { lastMessageAt: { gte: since }, messages: { some: { author: 'AI' }, none: { author: 'AGENT' } } } }),
      this.db.crmContact.count({ where: { stage: 'ENROLLED', updatedAt: { gte: since }, conversations: { some: { messages: { some: { author: 'AI' } } } } } }),
    ]);
    return { aiReplies, handoffs, aiOnlyConversations: aiOnly, enrolledWithAi: enrolled };
  }

  async firstReplyMinutes(since: Date) {
    const rows = await this.db.$queryRaw<{ minutes: number }[]>`
      SELECT EXTRACT(EPOCH FROM (r."createdAt" - i."createdAt")) / 60 AS "minutes"
      FROM (SELECT "conversationId", MIN("createdAt") AS "createdAt" FROM "CrmMessage" WHERE "direction" = 'IN' AND "createdAt" >= ${since} GROUP BY "conversationId") i
      JOIN LATERAL (SELECT MIN(m."createdAt") AS "createdAt" FROM "CrmMessage" m WHERE m."conversationId" = i."conversationId" AND m."direction" = 'OUT' AND m."createdAt" > i."createdAt") r ON r."createdAt" IS NOT NULL`;
    return rows.map((r) => Number(r.minutes));
  }
}
