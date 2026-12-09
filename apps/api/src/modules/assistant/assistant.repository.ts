import type { Db } from '../../infrastructure/db';

export type AiMessageRole = 'USER' | 'ASSISTANT' | 'TOOL';
export type AiActionStatus = 'PENDING' | 'CANCELLED' | 'EXECUTED' | 'FAILED' | 'EXPIRED';

export interface Citation {
  n: number;
  title: string;
  kind: string;
  refId: string | null;
}

export interface ThreadRow {
  id: string;
  userId: string;
  title: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface MessageRow {
  id: string;
  threadId: string;
  role: AiMessageRole;
  content: string;
  toolCalls: { id: string; name: string; arguments: Record<string, unknown> }[] | null;
  toolCallId: string | null;
  toolName: string | null;
  citations: Citation[] | null;
  model: string | null;
  rating: number | null;
  createdAt: Date;
}

export interface ActionRow {
  id: string;
  threadId: string;
  userId: string;
  tool: string;
  arguments: Record<string, unknown>;
  summary: string;
  status: AiActionStatus;
  result: unknown;
  error: string | null;
  expiresAt: Date;
  decidedAt: Date | null;
  createdAt: Date;
}

export interface AssistantRepository {
  createThread(userId: string, title: string): Promise<ThreadRow>;
  getThread(id: string): Promise<ThreadRow | null>;
  listThreads(userId: string, limit: number): Promise<ThreadRow[]>;
  renameThread(id: string, title: string): Promise<void>;
  deleteThread(id: string): Promise<void>;
  touchThread(id: string): Promise<void>;
  addMessage(m: Omit<MessageRow, 'id' | 'createdAt' | 'rating'>): Promise<MessageRow>;
  /** Oldest first; the last `limit` messages. */
  messages(threadId: string, limit: number): Promise<MessageRow[]>;
  getMessage(id: string): Promise<MessageRow | null>;
  rateMessage(id: string, rating: number | null): Promise<void>;
  createAction(a: Pick<ActionRow, 'threadId' | 'userId' | 'tool' | 'arguments' | 'summary' | 'expiresAt'>): Promise<ActionRow>;
  getAction(id: string): Promise<ActionRow | null>;
  /** Moves a PENDING action to `status` only if it is still PENDING (no double execution). Returns whether it moved. */
  decideAction(id: string, status: Exclude<AiActionStatus, 'PENDING'>, at: Date): Promise<boolean>;
  finishAction(id: string, status: 'EXECUTED' | 'FAILED', result: unknown, error: string | null): Promise<void>;
  pendingActions(threadId: string): Promise<ActionRow[]>;
}

const asMessage = (r: { toolCalls: unknown; citations: unknown } & Omit<MessageRow, 'toolCalls' | 'citations'>): MessageRow => ({
  ...r,
  toolCalls: (r.toolCalls as MessageRow['toolCalls']) ?? null,
  citations: (r.citations as Citation[] | null) ?? null,
});
const asAction = (r: { arguments: unknown } & Omit<ActionRow, 'arguments'>): ActionRow => ({ ...r, arguments: (r.arguments ?? {}) as Record<string, unknown> });

export class PrismaAssistantRepository implements AssistantRepository {
  constructor(private readonly db: Db) {}

  createThread(userId: string, title: string) {
    return this.db.aiThread.create({ data: { userId, title } });
  }
  getThread(id: string) {
    return this.db.aiThread.findUnique({ where: { id } });
  }
  listThreads(userId: string, limit: number) {
    return this.db.aiThread.findMany({ where: { userId }, orderBy: { updatedAt: 'desc' }, take: limit });
  }
  async renameThread(id: string, title: string) {
    await this.db.aiThread.update({ where: { id }, data: { title } });
  }
  async deleteThread(id: string) {
    await this.db.aiThread.delete({ where: { id } });
  }
  async touchThread(id: string) {
    await this.db.aiThread.update({ where: { id }, data: { updatedAt: new Date() } });
  }
  async addMessage(m: Omit<MessageRow, 'id' | 'createdAt' | 'rating'>) {
    const row = await this.db.aiMessage.create({
      data: { ...m, toolCalls: m.toolCalls ? (m.toolCalls as unknown as object[]) : undefined, citations: m.citations ? (m.citations as unknown as object[]) : undefined },
    });
    return asMessage(row);
  }
  async messages(threadId: string, limit: number) {
    const rows = await this.db.aiMessage.findMany({ where: { threadId }, orderBy: { createdAt: 'desc' }, take: limit });
    return rows.reverse().map(asMessage);
  }
  async getMessage(id: string) {
    const r = await this.db.aiMessage.findUnique({ where: { id } });
    return r ? asMessage(r) : null;
  }
  async rateMessage(id: string, rating: number | null) {
    await this.db.aiMessage.update({ where: { id }, data: { rating } });
  }
  async createAction(a: Pick<ActionRow, 'threadId' | 'userId' | 'tool' | 'arguments' | 'summary' | 'expiresAt'>) {
    return asAction(await this.db.aiAction.create({ data: { ...a, arguments: a.arguments as object } }));
  }
  async getAction(id: string) {
    const r = await this.db.aiAction.findUnique({ where: { id } });
    return r ? asAction(r) : null;
  }
  async decideAction(id: string, status: Exclude<AiActionStatus, 'PENDING'>, at: Date) {
    const r = await this.db.aiAction.updateMany({ where: { id, status: 'PENDING' }, data: { status, decidedAt: at } });
    return r.count === 1;
  }
  async finishAction(id: string, status: 'EXECUTED' | 'FAILED', result: unknown, error: string | null) {
    await this.db.aiAction.update({ where: { id }, data: { status, result: (result ?? undefined) as object | undefined, error } });
  }
  async pendingActions(threadId: string) {
    return (await this.db.aiAction.findMany({ where: { threadId, status: 'PENDING' }, orderBy: { createdAt: 'asc' } })).map(asAction);
  }
}
