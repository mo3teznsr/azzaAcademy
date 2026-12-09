import { AI_PROVIDER_BASE_URLS, type AiProvider, type AiTask } from '@azza/shared';
import { AppError, BusinessRuleError } from '../../core/errors';
import type { Clock, LlmChatRequest, LlmClientFactory, LlmToolCall, LlmUsage } from '../../core/ports';
import type { SecretBox } from '../../infrastructure/crypto/secret-box';
import { LlmProviderError } from '../../infrastructure/ai/llm-clients';
import type { AiAssignmentRow, AiCredentialRow, AiRepository } from './ai.repository';

export interface AiCallContext {
  /** The user the call is for (counts toward their daily limit); null for system jobs. */
  userId: string | null;
}

export interface AiCallMeta {
  provider: AiProvider;
  model: string;
  usedFallback: boolean;
  usage: LlmUsage;
  costFils: number;
  durationMs: number;
}

interface Target {
  credential: AiCredentialRow;
  model: string;
  fallback: boolean;
}

/** First instant of the current UTC month. */
export const monthStart = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

/** Fils for a call, rounded up so many tiny calls never add up to free. */
export const costOf = (usage: LlmUsage, a: Pick<AiAssignmentRow, 'inputPriceFilsPerM' | 'outputPriceFilsPerM'>) =>
  Math.ceil((usage.inputTokens * a.inputPriceFilsPerM + usage.outputTokens * a.outputPriceFilsPerM) / 1_000_000);

export const effectiveBaseUrl = (c: Pick<AiCredentialRow, 'provider' | 'baseUrl'>) => c.baseUrl ?? AI_PROVIDER_BASE_URLS[c.provider];

/**
 * The one door every AI feature goes through: picks the model assigned to the task, enforces the monthly budget and the
 * per-user daily limit, falls back to the backup model when the primary fails, and records every attempt in `AiUsage`.
 */
export class AiGateway {
  constructor(
    private readonly repo: AiRepository,
    private readonly clients: LlmClientFactory,
    private readonly box: SecretBox,
    private readonly clock: Clock,
  ) {}

  async isConfigured(task: AiTask): Promise<boolean> {
    return !!(await this.repo.getAssignment(task));
  }

  /** The main model assigned to a task (null when none). Embeddings are tagged with it, so a model change re-indexes. */
  async modelFor(task: AiTask): Promise<string | null> {
    return (await this.repo.getAssignment(task))?.model ?? null;
  }

  async chat(task: AiTask, req: Omit<LlmChatRequest, 'model'>, ctx: AiCallContext): Promise<AiCallMeta & { text: string; toolCalls: LlmToolCall[] }> {
    return this.run(task, ctx, async (client, model) => {
      const r = await client.chat({ ...req, model });
      return { usage: r.usage, value: { text: r.text, toolCalls: r.toolCalls ?? [] } };
    });
  }

  async transcribe(file: { bytes: Uint8Array; fileName: string; contentType: string }, ctx: AiCallContext, language?: string): Promise<AiCallMeta & { text: string }> {
    return this.run('TRANSCRIPTION', ctx, async (client, model) => {
      const r = await client.transcribe({ model, file, language });
      return { usage: r.usage, value: { text: r.text } };
    });
  }

  async embed(input: string[], ctx: AiCallContext, task: AiTask = 'EMBEDDING'): Promise<AiCallMeta & { vectors: number[][] }> {
    return this.run(task, ctx, async (client, model) => {
      const r = await client.embed({ model, input });
      return { usage: r.usage, value: { vectors: r.vectors } };
    });
  }

  private async run<T>(task: AiTask, ctx: AiCallContext, fn: (client: ReturnType<LlmClientFactory['create']>, model: string) => Promise<{ usage: LlmUsage; value: T }>): Promise<AiCallMeta & T> {
    const assignment = await this.repo.getAssignment(task);
    if (!assignment) throw new BusinessRuleError(`No AI model is set up for ${task}. An admin can assign one in Admin › AI.`, 'AI_NOT_CONFIGURED', { task });
    await this.checkLimits(ctx);

    const targets = await this.targets(assignment);
    if (!targets.length) throw new BusinessRuleError(`The AI key for ${task} is turned off.`, 'AI_NOT_CONFIGURED', { task });

    let lastError: unknown = null;
    for (const target of targets) {
      const started = this.clock.now();
      const t0 = performance.now();
      try {
        const client = this.clients.create({ provider: target.credential.provider, apiKey: this.box.open(target.credential.encryptedKey), baseUrl: effectiveBaseUrl(target.credential) ?? '' });
        const { usage, value } = await fn(client, target.model);
        const durationMs = Math.round(performance.now() - t0);
        const costFils = costOf(usage, assignment);
        await this.record(task, target, ctx, { usage, costFils, ok: true, error: null, durationMs, at: started });
        return { ...value, provider: target.credential.provider, model: target.model, usedFallback: target.fallback, usage, costFils, durationMs };
      } catch (e) {
        lastError = e;
        const message = e instanceof LlmProviderError ? e.message : e instanceof Error && e.message.startsWith('AI_KEYS_ENCRYPTION_KEY') ? e.message : 'Unexpected error';
        await this.record(task, target, ctx, { usage: { inputTokens: 0, outputTokens: 0 }, costFils: 0, ok: false, error: message, durationMs: Math.round(performance.now() - t0), at: started });
        if (!(e instanceof LlmProviderError)) break;
      }
    }
    const detail = lastError instanceof LlmProviderError ? lastError.message : null;
    // Never 502/504: Cloudflare swaps those for its own page without CORS headers, so the browser only sees a network error.
    if (lastError instanceof LlmProviderError && lastError.status === 429) {
      throw new AppError('The AI provider’s usage limit is reached. An admin can check the plan or add a backup model in Admin › AI.', 429, 'AI_PROVIDER_LIMIT', { detail });
    }
    throw new AppError('The AI provider could not answer. Try again in a moment.', 503, 'AI_PROVIDER_ERROR', detail ? { detail } : undefined);
  }

  private async checkLimits(ctx: AiCallContext) {
    const limits = await this.repo.getLimits();
    const now = this.clock.now();
    if (limits.monthlyBudgetFils !== null) {
      const spent = (await this.repo.usageSince(monthStart(now))).costFils;
      if (spent >= limits.monthlyBudgetFils) throw new BusinessRuleError('The monthly AI budget is used up.', 'AI_BUDGET_REACHED');
    }
    if (limits.userDailyRequests !== null && ctx.userId) {
      const used = await this.repo.userRequestsSince(ctx.userId, new Date(now.getTime() - 24 * 3600_000));
      if (used >= limits.userDailyRequests) throw new AppError('You reached today’s AI limit. Try again tomorrow.', 429, 'AI_DAILY_LIMIT');
    }
  }

  private async targets(a: AiAssignmentRow): Promise<Target[]> {
    const out: Target[] = [];
    const primary = await this.repo.getCredential(a.credentialId);
    if (primary?.enabled) out.push({ credential: primary, model: a.model, fallback: false });
    if (a.fallbackCredentialId && a.fallbackModel) {
      const fb = await this.repo.getCredential(a.fallbackCredentialId);
      if (fb?.enabled) out.push({ credential: fb, model: a.fallbackModel, fallback: true });
    }
    return out;
  }

  private record(task: AiTask, target: Target, ctx: AiCallContext, r: { usage: LlmUsage; costFils: number; ok: boolean; error: string | null; durationMs: number; at: Date }) {
    return this.repo
      .recordUsage({ task, credentialId: target.credential.id, model: target.model, userId: ctx.userId, inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens, costFils: r.costFils, ok: r.ok, error: r.error, durationMs: r.durationMs, at: r.at })
      .catch((e) => console.error('[ai] could not record usage', e));
  }
}
