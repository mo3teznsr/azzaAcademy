import type { AiLimitsInput, AiProvider, AiTask } from '@azza/shared';
import type { Db } from '../../infrastructure/db';

export interface AiCredentialRow {
  id: string;
  provider: AiProvider;
  label: string;
  baseUrl: string | null;
  encryptedKey: string;
  keyLast4: string;
  enabled: boolean;
  lastTestedAt: Date | null;
  lastTestOk: boolean | null;
  lastTestError: string | null;
  createdAt: Date;
}

export interface AiAssignmentRow {
  task: AiTask;
  credentialId: string;
  model: string;
  fallbackCredentialId: string | null;
  fallbackModel: string | null;
  inputPriceFilsPerM: number;
  outputPriceFilsPerM: number;
}

export interface AiUsageEntry {
  task: AiTask;
  credentialId: string | null;
  model: string;
  userId: string | null;
  inputTokens: number;
  outputTokens: number;
  costFils: number;
  ok: boolean;
  error: string | null;
  durationMs: number;
  at: Date;
}

export interface AiUsageTotals {
  costFils: number;
  requests: number;
  failed: number;
  inputTokens: number;
  outputTokens: number;
  byTask: { task: AiTask; requests: number; costFils: number }[];
}

export interface AiRepository {
  listCredentials(): Promise<AiCredentialRow[]>;
  getCredential(id: string): Promise<AiCredentialRow | null>;
  createCredential(data: Omit<AiCredentialRow, 'id' | 'createdAt' | 'lastTestedAt' | 'lastTestOk' | 'lastTestError' | 'enabled'> & { createdById: string | null }): Promise<AiCredentialRow>;
  updateCredential(id: string, data: Partial<Omit<AiCredentialRow, 'id' | 'createdAt' | 'provider'>>): Promise<AiCredentialRow>;
  deleteCredential(id: string): Promise<void>;
  listAssignments(): Promise<AiAssignmentRow[]>;
  getAssignment(task: AiTask): Promise<AiAssignmentRow | null>;
  saveAssignment(row: AiAssignmentRow): Promise<AiAssignmentRow>;
  deleteAssignment(task: AiTask): Promise<void>;
  getLimits(): Promise<AiLimitsInput>;
  saveLimits(limits: AiLimitsInput): Promise<AiLimitsInput>;
  recordUsage(entry: AiUsageEntry): Promise<void>;
  usageSince(since: Date): Promise<AiUsageTotals>;
  /** Calls (ok or not) by one user since a moment — the per-user daily limit. */
  userRequestsSince(userId: string, since: Date): Promise<number>;
}

const NO_LIMITS: AiLimitsInput = { monthlyBudgetFils: null, userDailyRequests: null };

export class PrismaAiRepository implements AiRepository {
  constructor(private readonly db: Db) {}

  listCredentials() {
    return this.db.aiProviderCredential.findMany({ orderBy: { createdAt: 'asc' } });
  }

  getCredential(id: string) {
    return this.db.aiProviderCredential.findUnique({ where: { id } });
  }

  createCredential(data: Parameters<AiRepository['createCredential']>[0]) {
    return this.db.aiProviderCredential.create({ data });
  }

  updateCredential(id: string, data: Parameters<AiRepository['updateCredential']>[1]) {
    return this.db.aiProviderCredential.update({ where: { id }, data });
  }

  async deleteCredential(id: string) {
    await this.db.aiProviderCredential.delete({ where: { id } });
  }

  listAssignments() {
    return this.db.aiModelAssignment.findMany({ orderBy: { task: 'asc' }, omit: { updatedAt: true } });
  }

  getAssignment(task: AiTask) {
    return this.db.aiModelAssignment.findUnique({ where: { task }, omit: { updatedAt: true } });
  }

  saveAssignment(row: AiAssignmentRow) {
    const { task, ...data } = row;
    return this.db.aiModelAssignment.upsert({ where: { task }, create: row, update: data, omit: { updatedAt: true } });
  }

  async deleteAssignment(task: AiTask) {
    await this.db.aiModelAssignment.deleteMany({ where: { task } });
  }

  async getLimits() {
    const row = await this.db.aiSettings.findUnique({ where: { id: 'default' } });
    return row ? { monthlyBudgetFils: row.monthlyBudgetFils, userDailyRequests: row.userDailyRequests } : NO_LIMITS;
  }

  async saveLimits(limits: AiLimitsInput) {
    const row = await this.db.aiSettings.upsert({ where: { id: 'default' }, create: { id: 'default', ...limits }, update: limits });
    return { monthlyBudgetFils: row.monthlyBudgetFils, userDailyRequests: row.userDailyRequests };
  }

  async recordUsage({ at, ...e }: AiUsageEntry) {
    await this.db.aiUsage.create({ data: { ...e, error: e.error?.slice(0, 500) ?? null, createdAt: at } });
  }

  async usageSince(since: Date): Promise<AiUsageTotals> {
    const where = { createdAt: { gte: since } };
    const [all, failed, byTask] = await Promise.all([
      this.db.aiUsage.aggregate({ where, _count: true, _sum: { costFils: true, inputTokens: true, outputTokens: true } }),
      this.db.aiUsage.count({ where: { ...where, ok: false } }),
      this.db.aiUsage.groupBy({ by: ['task'], where, _count: true, _sum: { costFils: true } }),
    ]);
    return {
      costFils: all._sum.costFils ?? 0,
      requests: all._count,
      failed,
      inputTokens: all._sum.inputTokens ?? 0,
      outputTokens: all._sum.outputTokens ?? 0,
      byTask: byTask.map((r) => ({ task: r.task, requests: r._count, costFils: r._sum.costFils ?? 0 })),
    };
  }

  userRequestsSince(userId: string, since: Date) {
    return this.db.aiUsage.count({ where: { userId, createdAt: { gte: since } } });
  }
}
