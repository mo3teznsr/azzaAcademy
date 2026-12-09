import { describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import type { AiLimitsInput, AiTask } from '@azza/shared';
import type { LlmClient, LlmClientConfig, LlmClientFactory } from '../src/core/ports';
import { errorHandler } from '../src/http/error-handler';
import type { AppEnv, CurrentUser } from '../src/http/types';
import { FixedClock } from '../src/infrastructure/clock';
import { AnthropicClient, FakeLlmClient, LlmProviderError, OpenAiCompatibleClient, joinUrl } from '../src/infrastructure/ai/llm-clients';
import { AesGcmSecretBox, disabledSecretBox, resolveSecretBoxKey, type SecretBox } from '../src/infrastructure/crypto/secret-box';
import type { AuditEntry, AuditLog } from '../src/modules/audit/audit-log';
import { AiGateway, costOf, monthStart } from '../src/modules/ai/ai-gateway';
import { AiSettingsService } from '../src/modules/ai/ai-settings.service';
import { adminAiRoutes } from '../src/modules/ai/ai.routes';
import type { AiAssignmentRow, AiCredentialRow, AiRepository, AiUsageEntry, AiUsageTotals } from '../src/modules/ai/ai.repository';

const KEY = Buffer.alloc(32, 7);
const NOW = new Date('2026-12-09T10:00:00Z');
const admin: CurrentUser = { id: 'admin1', name: 'Admin', email: 'a@x.test', role: 'ADMIN', locale: 'en', timezone: 'Asia/Dubai' };

class MemAiRepo implements AiRepository {
  credentials = new Map<string, AiCredentialRow>();
  assignments = new Map<AiTask, AiAssignmentRow>();
  limits: AiLimitsInput = { monthlyBudgetFils: null, userDailyRequests: null };
  usage: AiUsageEntry[] = [];
  private n = 0;

  async listCredentials() {
    return [...this.credentials.values()];
  }
  async getCredential(id: string) {
    return this.credentials.get(id) ?? null;
  }
  async createCredential(data: Parameters<AiRepository['createCredential']>[0]) {
    const { createdById: _, ...rest } = data;
    const row: AiCredentialRow = { ...rest, id: `cred${++this.n}`, enabled: true, lastTestedAt: null, lastTestOk: null, lastTestError: null, createdAt: NOW };
    this.credentials.set(row.id, row);
    return row;
  }
  async updateCredential(id: string, data: Parameters<AiRepository['updateCredential']>[1]) {
    const row = { ...this.credentials.get(id)!, ...data };
    this.credentials.set(id, row);
    return row;
  }
  async deleteCredential(id: string) {
    this.credentials.delete(id);
  }
  async listAssignments() {
    return [...this.assignments.values()];
  }
  async getAssignment(task: AiTask) {
    return this.assignments.get(task) ?? null;
  }
  async saveAssignment(row: AiAssignmentRow) {
    this.assignments.set(row.task, row);
    return row;
  }
  async deleteAssignment(task: AiTask) {
    this.assignments.delete(task);
  }
  async getLimits() {
    return this.limits;
  }
  async saveLimits(l: AiLimitsInput) {
    return (this.limits = l);
  }
  async recordUsage(e: AiUsageEntry) {
    this.usage.push(e);
  }
  async usageSince(since: Date): Promise<AiUsageTotals> {
    const rows = this.usage.filter((u) => u.at >= since);
    return {
      costFils: rows.reduce((s, u) => s + u.costFils, 0),
      requests: rows.length,
      failed: rows.filter((u) => !u.ok).length,
      inputTokens: rows.reduce((s, u) => s + u.inputTokens, 0),
      outputTokens: rows.reduce((s, u) => s + u.outputTokens, 0),
      byTask: [],
    };
  }
  async userRequestsSince(userId: string, since: Date) {
    return this.usage.filter((u) => u.userId === userId && u.at >= since).length;
  }
}

class RecordingAudit implements AuditLog {
  entries: AuditEntry[] = [];
  async record(e: AuditEntry) {
    this.entries.push(e);
  }
  async forEntity() {
    return [];
  }
}

/** Hands out a client per API key, so a test can make one key fail and another work. */
class KeyedFactory implements LlmClientFactory {
  created: LlmClientConfig[] = [];
  constructor(private readonly byKey: Record<string, LlmClient>) {}
  create(config: LlmClientConfig) {
    this.created.push(config);
    return this.byKey[config.apiKey] ?? new FakeLlmClient();
  }
}

function build(opts: { box?: SecretBox; clients?: Record<string, LlmClient> } = {}) {
  const repo = new MemAiRepo();
  const box = opts.box ?? new AesGcmSecretBox(KEY);
  const factory = new KeyedFactory(opts.clients ?? {});
  const clock = new FixedClock(NOW);
  const audit = new RecordingAudit();
  const gateway = new AiGateway(repo, factory, box, clock);
  const service = new AiSettingsService(repo, factory, box, audit, gateway, clock);
  return { repo, box, factory, clock, audit, gateway, service };
}

/** A fetch stand-in that records requests and answers from a script. */
function fakeFetch(answer: (url: string, init: RequestInit) => { status?: number; body: unknown }) {
  const calls: { url: string; init: RequestInit; body: unknown }[] = [];
  const fn = async (url: string, init: RequestInit) => {
    calls.push({ url, init, body: init.body ? JSON.parse(String(init.body)) : null });
    const a = answer(url, init);
    return new Response(typeof a.body === 'string' ? a.body : JSON.stringify(a.body), { status: a.status ?? 200 });
  };
  return { fn, calls };
}

describe('SecretBox', () => {
  test('round-trips and uses a fresh IV per value', () => {
    const box = new AesGcmSecretBox(KEY);
    const a = box.seal('sk-live-123456');
    const b = box.seal('sk-live-123456');
    expect(a).not.toBe(b);
    expect(a.startsWith('v1.')).toBe(true);
    expect(a).not.toContain('sk-live');
    expect(box.open(a)).toBe('sk-live-123456');
  });

  test('rejects a tampered value and a different key', () => {
    const box = new AesGcmSecretBox(KEY);
    const sealed = box.seal('secret');
    const parts = sealed.split('.');
    parts[3] = Buffer.from('XXXXXX').toString('base64url');
    expect(() => box.open(parts.join('.'))).toThrow();
    expect(() => new AesGcmSecretBox(Buffer.alloc(32, 1)).open(sealed)).toThrow();
  });

  test('key resolution: explicit hex/base64, derived outside production, none in production, bad length throws', () => {
    const base = { BETTER_AUTH_SECRET: 'x'.repeat(32) };
    expect(resolveSecretBoxKey({ ...base, NODE_ENV: 'production', AI_KEYS_ENCRYPTION_KEY: 'ab'.repeat(32) })?.length).toBe(32);
    expect(resolveSecretBoxKey({ ...base, NODE_ENV: 'production', AI_KEYS_ENCRYPTION_KEY: KEY.toString('base64') })?.equals(KEY)).toBe(true);
    expect(resolveSecretBoxKey({ ...base, NODE_ENV: 'development' })?.length).toBe(32);
    expect(resolveSecretBoxKey({ ...base, NODE_ENV: 'production' })).toBeNull();
    expect(() => resolveSecretBoxKey({ ...base, NODE_ENV: 'production', AI_KEYS_ENCRYPTION_KEY: 'short' })).toThrow('32 bytes');
  });
});

describe('HTTP clients', () => {
  test('OpenAI-compatible chat: URL, bearer key, images as image_url, usage parsed', async () => {
    const f = fakeFetch(() => ({ body: { choices: [{ message: { content: 'hi' } }], usage: { prompt_tokens: 12, completion_tokens: 3 } } }));
    const client = new OpenAiCompatibleClient({ provider: 'VERCEL', apiKey: 'vk-1', baseUrl: 'https://ai-gateway.vercel.sh/v1/' }, f.fn);
    const r = await client.chat({ model: 'openai/gpt-5', messages: [{ role: 'user', content: [{ type: 'text', text: 'read' }, { type: 'image', url: 'data:image/png;base64,AAA' }] }], maxTokens: 50 });
    expect(r).toEqual({ text: 'hi', toolCalls: [], usage: { inputTokens: 12, outputTokens: 3 } });
    expect(f.calls[0]!.url).toBe('https://ai-gateway.vercel.sh/v1/chat/completions');
    expect((f.calls[0]!.init.headers as Record<string, string>).Authorization).toBe('Bearer vk-1');
    expect(f.calls[0]!.body).toEqual({
      model: 'openai/gpt-5',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'read' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAA' } }] }],
      max_tokens: 50,
    });
  });

  test('embeddings keep input order; provider errors carry the message, never the key', async () => {
    const f = fakeFetch((url) =>
      url.endsWith('/embeddings')
        ? { body: { data: [{ index: 1, embedding: [2] }, { index: 0, embedding: [1] }], usage: { prompt_tokens: 4 } } }
        : { status: 401, body: { error: { message: 'Invalid API key' } } },
    );
    const client = new OpenAiCompatibleClient({ provider: 'OPENROUTER', apiKey: 'or-secret-key', baseUrl: 'https://openrouter.ai/api/v1' }, f.fn);
    expect((await client.embed({ model: 'e', input: ['a', 'b'] })).vectors).toEqual([[1], [2]]);
    const err = await client.chat({ model: 'm', messages: [{ role: 'user', content: 'x' }] }).catch((e) => e);
    expect(err).toBeInstanceOf(LlmProviderError);
    expect(err.message).toBe('401: Invalid API key');
    expect(err.message).not.toContain('or-secret-key');
  });

  test('OpenCode lists models from its catalog URL, only those served by Chat Completions or embeddings', async () => {
    const f = fakeFetch(() => ({
      body: {
        data: [
          { id: 'kimi-k3', name: 'Kimi K3', api: { 'chat-completions': { base_url: 'x' } } },
          { id: 'claude-x', name: 'Claude', api: { messages: { base_url: 'x' } } },
          { id: 'gpt-x', name: 'GPT', api: { responses: { base_url: 'x' } } },
        ],
      },
    }));
    const client = new OpenAiCompatibleClient({ provider: 'OPENCODE', apiKey: 'oc', baseUrl: 'https://opencode.ai/inference/openai/v1' }, f.fn);
    expect(await client.listModels()).toEqual([{ id: 'kimi-k3', name: 'Kimi K3' }]);
    expect(f.calls[0]!.url).toBe('https://opencode.ai/inference/v1/models');
  });

  test('Anthropic: system split out, x-api-key header, base64 images, no embeddings', async () => {
    const f = fakeFetch(() => ({ body: { content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 5, output_tokens: 1 } } }));
    const client = new AnthropicClient({ provider: 'ANTHROPIC', apiKey: 'ak', baseUrl: 'https://api.anthropic.com/v1' }, f.fn);
    const r = await client.chat({ model: 'claude-x', messages: [{ role: 'system', content: 'Be brief' }, { role: 'user', content: [{ type: 'image', url: 'data:image/jpeg;base64,QQ==' }] }] });
    expect(r.text).toBe('ok');
    expect(f.calls[0]!.url).toBe('https://api.anthropic.com/v1/messages');
    expect((f.calls[0]!.init.headers as Record<string, string>)['x-api-key']).toBe('ak');
    expect(f.calls[0]!.body).toMatchObject({ system: 'Be brief', max_tokens: 1024, messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'QQ==' } }] }] });
    await expect(client.embed()).rejects.toBeInstanceOf(LlmProviderError);
  });

  test('joinUrl', () => {
    expect(joinUrl('https://a/v1/', '/models')).toBe('https://a/v1/models');
  });
});

describe('AiSettingsService', () => {
  test('saves the key encrypted, shows only the last four, audits without the key', async () => {
    const { service, repo, box, audit } = build();
    const view = await service.createCredential({ provider: 'OPENROUTER', label: 'Main', apiKey: 'sk-or-abcdefgh1234' }, admin);
    const stored = repo.credentials.get(view.id)!;
    expect(stored.encryptedKey).not.toContain('sk-or');
    expect(box.open(stored.encryptedKey)).toBe('sk-or-abcdefgh1234');
    expect(view.keyLast4).toBe('1234');
    expect(view.effectiveBaseUrl).toBe('https://openrouter.ai/api/v1');
    expect(JSON.stringify(await service.view())).not.toContain('sk-or');
    expect(JSON.stringify(audit.entries)).not.toContain('sk-or');
    expect(audit.entries[0]!.action).toBe('AI_CREDENTIAL_CREATED');
  });

  test('refuses to save keys without an encryption key', async () => {
    const { service } = build({ box: disabledSecretBox });
    await expect(service.createCredential({ provider: 'OPENAI', label: 'x', apiKey: 'sk-12345678' }, admin)).rejects.toMatchObject({ code: 'AI_ENCRYPTION_KEY_MISSING' });
    expect((await service.view()).encryptionReady).toBe(false);
  });

  test('replacing a key resets the last test; the audit says it was replaced', async () => {
    const { service, repo, audit } = build();
    const c = await service.createCredential({ provider: 'OPENAI', label: 'x', apiKey: 'sk-old-0000' }, admin);
    await repo.updateCredential(c.id, { lastTestOk: true, lastTestedAt: NOW });
    const after = await service.updateCredential(c.id, { apiKey: 'sk-new-9999' }, admin);
    expect(after.keyLast4).toBe('9999');
    expect(after.lastTestOk).toBeNull();
    expect(audit.entries.at(-1)!.data).toMatchObject({ keyReplaced: true });
    expect(JSON.stringify(audit.entries)).not.toContain('sk-new');
  });

  test('test connection stores the result', async () => {
    const { service, repo } = build({ clients: { 'bad-key-0000': new FakeLlmClient({ fail: '401: Invalid key' }) } });
    const good = await service.createCredential({ provider: 'OPENAI', label: 'good', apiKey: 'good-key-1111' }, admin);
    const bad = await service.createCredential({ provider: 'OPENAI', label: 'bad', apiKey: 'bad-key-0000' }, admin);
    expect(await service.testCredential(good.id)).toEqual({ ok: true, error: null, models: 2 });
    expect(await service.testCredential(bad.id)).toEqual({ ok: false, error: '401: Invalid key', models: null });
    expect(repo.credentials.get(bad.id)!.lastTestOk).toBe(false);
  });

  test('a key in use cannot be deleted; Anthropic cannot serve embeddings', async () => {
    const { service } = build();
    const a = await service.createCredential({ provider: 'ANTHROPIC', label: 'Claude', apiKey: 'ak-12345678' }, admin);
    await service.assign('CHAT', { credentialId: a.id, model: 'claude-x' }, admin);
    await expect(service.deleteCredential(a.id, admin)).rejects.toMatchObject({ status: 409 });
    await expect(service.assign('EMBEDDING', { credentialId: a.id, model: 'x' }, admin)).rejects.toMatchObject({ code: 'AI_NO_EMBEDDINGS' });
    await service.unassign('CHAT', admin);
    await service.deleteCredential(a.id, admin);
    expect((await service.view()).credentials).toEqual([]);
  });
});

describe('AiGateway', () => {
  async function setup(opts: { primaryFails?: boolean } = {}) {
    const ctx = build({ clients: { 'primary-key': new FakeLlmClient(opts.primaryFails ? { fail: '503: overloaded' } : {}), 'backup-key': new FakeLlmClient() } });
    const p = await ctx.service.createCredential({ provider: 'OPENROUTER', label: 'P', apiKey: 'primary-key' }, admin);
    const b = await ctx.service.createCredential({ provider: 'VERCEL', label: 'B', apiKey: 'backup-key' }, admin);
    await ctx.service.assign('ASSISTANT', { credentialId: p.id, model: 'm-primary', fallbackCredentialId: b.id, fallbackModel: 'm-backup', inputPriceFilsPerM: 1_000_000, outputPriceFilsPerM: 2_000_000 }, admin);
    return { ...ctx, p, b };
  }
  const ask = (g: AiGateway, userId: string | null = 'u1') => g.chat('ASSISTANT', { messages: [{ role: 'user', content: 'hello' }] }, { userId });

  test('a task with no model says so', async () => {
    const { gateway } = build();
    await expect(ask(gateway)).rejects.toMatchObject({ code: 'AI_NOT_CONFIGURED' });
  });

  test('answers with the primary, records tokens and cost', async () => {
    const { gateway, repo } = await setup();
    const r = await ask(gateway);
    expect(r).toMatchObject({ text: 'echo: hello', model: 'm-primary', provider: 'OPENROUTER', usedFallback: false });
    // 5 input tokens × 1 fils + 11 output × 2 fils
    expect(r.costFils).toBe(27);
    expect(repo.usage).toHaveLength(1);
    expect(repo.usage[0]).toMatchObject({ task: 'ASSISTANT', userId: 'u1', ok: true, costFils: 27, model: 'm-primary' });
  });

  test('falls back when the primary fails, and logs both attempts', async () => {
    const { gateway, repo } = await setup({ primaryFails: true });
    const r = await ask(gateway);
    expect(r).toMatchObject({ model: 'm-backup', provider: 'VERCEL', usedFallback: true });
    expect(repo.usage.map((u) => [u.model, u.ok, u.error])).toEqual([
      ['m-primary', false, '503: overloaded'],
      ['m-backup', true, null],
    ]);
  });

  test('a turned-off primary is skipped; all off is an error', async () => {
    const { gateway, repo, p, b } = await setup();
    await repo.updateCredential(p.id, { enabled: false });
    expect((await ask(gateway)).usedFallback).toBe(true);
    await repo.updateCredential(b.id, { enabled: false });
    await expect(ask(gateway)).rejects.toMatchObject({ code: 'AI_NOT_CONFIGURED' });
  });

  test('both failing is a 503 with the provider message', async () => {
    const ctx = build({ clients: { k1: new FakeLlmClient({ fail: '500: boom' }) } });
    const c = await ctx.service.createCredential({ provider: 'OPENAI', label: 'x', apiKey: 'k1' }, admin);
    await ctx.service.assign('CHAT', { credentialId: c.id, model: 'm' }, admin);
    await expect(ctx.gateway.chat('CHAT', { messages: [{ role: 'user', content: 'x' }] }, { userId: null })).rejects.toMatchObject({ status: 503, code: 'AI_PROVIDER_ERROR', details: { detail: '500: boom' } });
  });

  test('a provider usage limit is a 429 the user can understand', async () => {
    const ctx = build({ clients: { k1: new FakeLlmClient({ fail: '429: Free usage limit reached', failStatus: 429 }) } });
    const c = await ctx.service.createCredential({ provider: 'OPENAI', label: 'x', apiKey: 'k1' }, admin);
    await ctx.service.assign('CHAT', { credentialId: c.id, model: 'm' }, admin);
    await expect(ctx.gateway.chat('CHAT', { messages: [{ role: 'user', content: 'x' }] }, { userId: null })).rejects.toMatchObject({ status: 429, code: 'AI_PROVIDER_LIMIT', details: { detail: '429: Free usage limit reached' } });
  });

  test('the monthly budget stops calls; last month does not count', async () => {
    const { gateway, repo } = await setup();
    repo.limits = { monthlyBudgetFils: 30, userDailyRequests: null };
    repo.usage.push({ task: 'CHAT', credentialId: null, model: 'old', userId: null, inputTokens: 0, outputTokens: 0, costFils: 999, ok: true, error: null, durationMs: 0, at: new Date('2026-11-30T23:00:00Z') });
    await ask(gateway); // 27 fils this month
    await ask(gateway); // 27 < 30 → allowed, now 54
    await expect(ask(gateway)).rejects.toMatchObject({ code: 'AI_BUDGET_REACHED' });
  });

  test('the per-user daily limit counts the last 24 hours, per user', async () => {
    const { gateway, repo, clock } = await setup();
    repo.limits = { monthlyBudgetFils: null, userDailyRequests: 2 };
    await ask(gateway, 'u1');
    await ask(gateway, 'u1');
    await expect(ask(gateway, 'u1')).rejects.toMatchObject({ status: 429, code: 'AI_DAILY_LIMIT' });
    await ask(gateway, 'u2');
    await ask(gateway, null); // system jobs have no daily limit
    clock.set(new Date(NOW.getTime() + 25 * 3600_000));
    await ask(gateway, 'u1');
  });

  test('embeddings go through the EMBEDDING assignment', async () => {
    const ctx = build();
    const c = await ctx.service.createCredential({ provider: 'OPENAI', label: 'x', apiKey: 'k-embed-1' }, admin);
    await ctx.service.assign('EMBEDDING', { credentialId: c.id, model: 'text-embedding-3-small' }, admin);
    const r = await ctx.gateway.embed(['a', 'bc'], { userId: null });
    expect(r.vectors).toHaveLength(2);
    expect(ctx.factory.created.at(-1)).toEqual({ provider: 'OPENAI', apiKey: 'k-embed-1', baseUrl: 'https://api.openai.com/v1' });
  });

  test('helpers', () => {
    expect(monthStart(NOW).toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(costOf({ inputTokens: 1, outputTokens: 0 }, { inputPriceFilsPerM: 1, outputPriceFilsPerM: 0 })).toBe(1);
  });
});

describe('HTTP', () => {
  const make = (who: CurrentUser | null) => {
    const ctx = build();
    const app = new Hono<AppEnv>();
    app.onError(errorHandler);
    app.use('*', async (c, next) => (c.set('user', who), next()));
    app.route('/admin/ai', adminAiRoutes(ctx.service));
    return { app, ...ctx };
  };
  const json = (method: string, body: unknown) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  test('admins only', async () => {
    expect((await make(null).app.request('/admin/ai')).status).toBe(401);
    expect((await make({ ...admin, role: 'TEACHER' }).app.request('/admin/ai')).status).toBe(403);
    expect((await make(admin).app.request('/admin/ai')).status).toBe(200);
  });

  test('create, list models, assign, playground', async () => {
    const { app } = make(admin);
    const created = await app.request('/admin/ai/credentials', json('POST', { provider: 'OPENROUTER', label: 'Main', apiKey: 'sk-or-0000abcd' }));
    expect(created.status).toBe(201);
    const cred = (await created.json()) as { id: string; keyLast4: string };
    expect(cred.keyLast4).toBe('abcd');
    const models = (await (await app.request(`/admin/ai/credentials/${cred.id}/models`)).json()) as { items: { id: string }[] };
    expect(models.items.map((m) => m.id)).toEqual(['fake-large', 'fake-small']);
    expect((await app.request('/admin/ai/assignments/CHAT', json('PUT', { credentialId: cred.id, model: 'fake-small' }))).status).toBe(200);
    const play = await app.request('/admin/ai/playground', json('POST', { task: 'CHAT', prompt: 'ping' }));
    expect(await play.json()).toMatchObject({ text: 'echo: ping', model: 'fake-small', usedFallback: false });
    expect((await app.request('/admin/ai/assignments/NOPE', json('PUT', { credentialId: cred.id, model: 'x' }))).status).toBe(400);
  });

  test('validation: custom needs a base URL; http only for localhost', async () => {
    const { app } = make(admin);
    expect((await app.request('/admin/ai/credentials', json('POST', { provider: 'CUSTOM', label: 'x', apiKey: 'k-12345678' }))).status).toBe(400);
    expect((await app.request('/admin/ai/credentials', json('POST', { provider: 'CUSTOM', label: 'x', apiKey: 'k-12345678', baseUrl: 'http://evil.test/v1' }))).status).toBe(400);
    expect((await app.request('/admin/ai/credentials', json('POST', { provider: 'CUSTOM', label: 'x', apiKey: 'k-12345678', baseUrl: 'http://localhost:11434/v1' }))).status).toBe(201);
  });
});
