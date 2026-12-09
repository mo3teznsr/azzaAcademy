import type { Db } from '../../infrastructure/db';

export interface PollRow {
  id: string;
  sessionId: string;
  question: string;
  options: string[];
  anonymous: boolean;
  status: 'OPEN' | 'CLOSED';
  createdById: string;
  createdAt: Date;
  closedAt: Date | null;
}

export interface VoteRow {
  pollId: string;
  userId: string;
  optionIndex: number;
  name: string;
}

export interface PollRepository {
  create(p: Pick<PollRow, 'sessionId' | 'question' | 'options' | 'anonymous' | 'createdById'>): Promise<PollRow>;
  get(id: string): Promise<PollRow | null>;
  list(sessionId: string): Promise<PollRow[]>;
  close(id: string, at: Date): Promise<void>;
  closeAll(sessionId: string, at: Date): Promise<void>;
  vote(pollId: string, userId: string, optionIndex: number): Promise<void>;
  votes(pollIds: string[]): Promise<VoteRow[]>;
}

const asPoll = (r: Omit<PollRow, 'options'> & { options: unknown }): PollRow => ({ ...r, options: Array.isArray(r.options) ? (r.options as string[]) : [] });

export class PrismaPollRepository implements PollRepository {
  constructor(private readonly db: Db) {}
  async create(p: Pick<PollRow, 'sessionId' | 'question' | 'options' | 'anonymous' | 'createdById'>) {
    return asPoll(await this.db.classPoll.create({ data: p }));
  }
  async get(id: string) {
    const r = await this.db.classPoll.findUnique({ where: { id } });
    return r ? asPoll(r) : null;
  }
  async list(sessionId: string) {
    return (await this.db.classPoll.findMany({ where: { sessionId }, orderBy: { createdAt: 'asc' } })).map(asPoll);
  }
  async close(id: string, at: Date) {
    await this.db.classPoll.updateMany({ where: { id, status: 'OPEN' }, data: { status: 'CLOSED', closedAt: at } });
  }
  async closeAll(sessionId: string, at: Date) {
    await this.db.classPoll.updateMany({ where: { sessionId, status: 'OPEN' }, data: { status: 'CLOSED', closedAt: at } });
  }
  async vote(pollId: string, userId: string, optionIndex: number) {
    await this.db.classPollVote.upsert({ where: { pollId_userId: { pollId, userId } }, create: { pollId, userId, optionIndex }, update: { optionIndex } });
  }
  async votes(pollIds: string[]) {
    if (!pollIds.length) return [];
    const rows = await this.db.classPollVote.findMany({ where: { pollId: { in: pollIds } } });
    const users = await this.db.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.userId))] } }, select: { id: true, name: true } });
    const names = new Map(users.map((u) => [u.id, u.name]));
    return rows.map((r) => ({ pollId: r.pollId, userId: r.userId, optionIndex: r.optionIndex, name: names.get(r.userId) ?? '' }));
  }
}
