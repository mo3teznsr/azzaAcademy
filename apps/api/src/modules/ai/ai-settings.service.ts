import {
  AI_PROVIDERS_WITHOUT_EMBEDDINGS,
  AI_PROVIDERS_WITHOUT_TRANSCRIPTION,
  type AiAdminView,
  type AiAssignmentInput,
  type AiAssignmentView,
  type AiCredentialInput,
  type AiCredentialPatch,
  type AiCredentialView,
  type AiLimitsInput,
  type AiModelOption,
  type AiPlaygroundInput,
  type AiPlaygroundResult,
  type AiTask,
  type AiTestResult,
  aiAssignmentInput,
} from '@azza/shared';
import { BusinessRuleError, ConflictError, NotFoundError } from '../../core/errors';
import type { Clock, LlmClientFactory } from '../../core/ports';
import type { CurrentUser } from '../../http/types';
import type { SecretBox } from '../../infrastructure/crypto/secret-box';
import { LlmProviderError } from '../../infrastructure/ai/llm-clients';
import type { AuditLog } from '../audit/audit-log';
import { AiGateway, effectiveBaseUrl, monthStart } from './ai-gateway';
import type { AiAssignmentRow, AiCredentialRow, AiRepository } from './ai.repository';

const toView = (c: AiCredentialRow): AiCredentialView => ({
  id: c.id,
  provider: c.provider,
  label: c.label,
  baseUrl: c.baseUrl,
  effectiveBaseUrl: effectiveBaseUrl(c),
  keyLast4: c.keyLast4,
  enabled: c.enabled,
  lastTestedAt: c.lastTestedAt?.toISOString() ?? null,
  lastTestOk: c.lastTestOk,
  lastTestError: c.lastTestError,
  createdAt: c.createdAt.toISOString(),
});

const last4 = (key: string) => key.slice(-4);

/** Admin › AI: provider keys (encrypted), the model per task, spend limits, usage and a playground. Every change is audited (never the key). */
export class AiSettingsService {
  constructor(
    private readonly repo: AiRepository,
    private readonly clients: LlmClientFactory,
    private readonly box: SecretBox,
    private readonly audit: AuditLog,
    private readonly gateway: AiGateway,
    private readonly clock: Clock,
  ) {}

  async view(): Promise<AiAdminView> {
    const [credentials, assignments, limits, usage] = await Promise.all([this.repo.listCredentials(), this.repo.listAssignments(), this.repo.getLimits(), this.repo.usageSince(monthStart(this.clock.now()))]);
    return {
      encryptionReady: this.box.enabled,
      credentials: credentials.map(toView),
      assignments: assignments.map((a): AiAssignmentView => ({ ...a })),
      limits,
      usage: { monthCostFils: usage.costFils, monthRequests: usage.requests, monthFailed: usage.failed, monthInputTokens: usage.inputTokens, monthOutputTokens: usage.outputTokens, byTask: usage.byTask },
    };
  }

  async createCredential(input: AiCredentialInput, actor: CurrentUser): Promise<AiCredentialView> {
    this.requireEncryption();
    const row = await this.repo.createCredential({ provider: input.provider, label: input.label, baseUrl: input.baseUrl ?? null, encryptedKey: this.box.seal(input.apiKey), keyLast4: last4(input.apiKey), createdById: actor.id });
    await this.audit.record({ actorId: actor.id, action: 'AI_CREDENTIAL_CREATED', entityType: 'AiProviderCredential', entityId: row.id, data: { provider: row.provider, label: row.label, baseUrl: row.baseUrl, keyLast4: row.keyLast4 } });
    return toView(row);
  }

  async updateCredential(id: string, patch: AiCredentialPatch, actor: CurrentUser): Promise<AiCredentialView> {
    const before = await this.credential(id);
    if (before.provider === 'CUSTOM' && patch.baseUrl === null) throw new BusinessRuleError('A custom provider needs a base URL', 'VALIDATION');
    const data: Parameters<AiRepository['updateCredential']>[1] = {};
    if (patch.label !== undefined) data.label = patch.label;
    if (patch.baseUrl !== undefined) data.baseUrl = patch.baseUrl ?? null;
    if (patch.enabled !== undefined) data.enabled = patch.enabled;
    if (patch.apiKey !== undefined) {
      this.requireEncryption();
      Object.assign(data, { encryptedKey: this.box.seal(patch.apiKey), keyLast4: last4(patch.apiKey), lastTestedAt: null, lastTestOk: null, lastTestError: null });
    }
    if (!Object.keys(data).length) return toView(before);
    const after = await this.repo.updateCredential(id, data);
    await this.audit.record({
      actorId: actor.id,
      action: 'AI_CREDENTIAL_UPDATED',
      entityType: 'AiProviderCredential',
      entityId: id,
      data: {
        before: { label: before.label, baseUrl: before.baseUrl, enabled: before.enabled, keyLast4: before.keyLast4 },
        after: { label: after.label, baseUrl: after.baseUrl, enabled: after.enabled, keyLast4: after.keyLast4 },
        keyReplaced: patch.apiKey !== undefined,
      },
    });
    return toView(after);
  }

  async deleteCredential(id: string, actor: CurrentUser): Promise<void> {
    const row = await this.credential(id);
    const used = (await this.repo.listAssignments()).filter((a) => a.credentialId === id).map((a) => a.task);
    if (used.length) throw new ConflictError(`This key serves ${used.join(', ')}. Assign another key to those tasks first.`, { tasks: used });
    await this.repo.deleteCredential(id);
    await this.audit.record({ actorId: actor.id, action: 'AI_CREDENTIAL_DELETED', entityType: 'AiProviderCredential', entityId: id, data: { provider: row.provider, label: row.label, keyLast4: row.keyLast4 } });
  }

  /** Lists the provider's models with the saved key; stores whether it worked. */
  async testCredential(id: string): Promise<AiTestResult> {
    const row = await this.credential(id);
    let result: AiTestResult;
    try {
      const models = await this.client(row).listModels();
      result = { ok: true, error: null, models: models.length };
    } catch (e) {
      result = { ok: false, error: e instanceof LlmProviderError ? e.message : e instanceof Error && e.message.startsWith('AI_KEYS') ? e.message : 'Unexpected error', models: null };
    }
    await this.repo.updateCredential(id, { lastTestedAt: this.clock.now(), lastTestOk: result.ok, lastTestError: result.error });
    return result;
  }

  async models(id: string): Promise<AiModelOption[]> {
    const row = await this.credential(id);
    try {
      const list = await this.client(row).listModels();
      return list.sort((a, b) => a.id.localeCompare(b.id));
    } catch (e) {
      throw new BusinessRuleError(e instanceof LlmProviderError ? `The provider refused: ${e.message}` : 'Could not list the models', 'AI_PROVIDER_ERROR');
    }
  }

  async assign(task: AiTask, raw: AiAssignmentInput, actor: CurrentUser): Promise<AiAssignmentView> {
    const input = aiAssignmentInput.parse(raw);
    const primary = await this.credential(input.credentialId);
    const fallback = input.fallbackCredentialId ? await this.credential(input.fallbackCredentialId) : null;
    if (task === 'EMBEDDING') {
      for (const c of [primary, fallback]) {
        if (c && AI_PROVIDERS_WITHOUT_EMBEDDINGS.includes(c.provider)) throw new BusinessRuleError(`${c.label} can't create embeddings; pick another provider`, 'AI_NO_EMBEDDINGS');
      }
    }
    if (task === 'TRANSCRIPTION') {
      for (const c of [primary, fallback]) {
        if (c && AI_PROVIDERS_WITHOUT_TRANSCRIPTION.includes(c.provider)) throw new BusinessRuleError(`${c.label} can't transcribe audio; pick another provider`, 'AI_NO_TRANSCRIPTION');
      }
    }
    const before = await this.repo.getAssignment(task);
    const row: AiAssignmentRow = {
      task,
      credentialId: primary.id,
      model: input.model,
      fallbackCredentialId: fallback?.id ?? null,
      fallbackModel: fallback ? (input.fallbackModel ?? null) : null,
      inputPriceFilsPerM: input.inputPriceFilsPerM,
      outputPriceFilsPerM: input.outputPriceFilsPerM,
    };
    const saved = await this.repo.saveAssignment(row);
    await this.audit.record({ actorId: actor.id, action: 'AI_MODEL_ASSIGNED', entityType: 'AiModelAssignment', entityId: task, data: { before, after: saved } });
    return { ...saved };
  }

  async unassign(task: AiTask, actor: CurrentUser): Promise<void> {
    const before = await this.repo.getAssignment(task);
    if (!before) return;
    await this.repo.deleteAssignment(task);
    await this.audit.record({ actorId: actor.id, action: 'AI_MODEL_UNASSIGNED', entityType: 'AiModelAssignment', entityId: task, data: { before } });
  }

  async saveLimits(input: AiLimitsInput, actor: CurrentUser): Promise<AiLimitsInput> {
    const before = await this.repo.getLimits();
    const after = await this.repo.saveLimits(input);
    await this.audit.record({ actorId: actor.id, action: 'AI_LIMITS_UPDATED', entityType: 'AiSettings', entityId: 'default', data: { before, after } });
    return after;
  }

  /** Runs one real call through the gateway (limits, fallback and usage included). */
  async playground(input: AiPlaygroundInput, actor: CurrentUser): Promise<AiPlaygroundResult> {
    const ctx = { userId: actor.id };
    if (input.task === 'EMBEDDING') {
      const r = await this.gateway.embed([input.prompt], ctx);
      return { text: null, dimensions: r.vectors[0]?.length ?? 0, model: r.model, provider: r.provider, usedFallback: r.usedFallback, inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens, costFils: r.costFils, durationMs: r.durationMs };
    }
    const r = await this.gateway.chat(input.task, { messages: [{ role: 'user', content: input.prompt }], maxTokens: 512 }, ctx);
    return { text: r.text, dimensions: null, model: r.model, provider: r.provider, usedFallback: r.usedFallback, inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens, costFils: r.costFils, durationMs: r.durationMs };
  }

  private requireEncryption() {
    if (!this.box.enabled) throw new BusinessRuleError('Set AI_KEYS_ENCRYPTION_KEY on the server before saving AI keys', 'AI_ENCRYPTION_KEY_MISSING');
  }

  private async credential(id: string) {
    const row = await this.repo.getCredential(id);
    if (!row) throw new NotFoundError('AI key', id);
    return row;
  }

  private client(row: AiCredentialRow) {
    return this.clients.create({ provider: row.provider, apiKey: this.box.open(row.encryptedKey), baseUrl: effectiveBaseUrl(row) ?? '' });
  }
}
