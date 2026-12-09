import type { LlmChatRequest, LlmChatResult, LlmClient, LlmClientConfig, LlmClientFactory, LlmEmbedResult, LlmMessage, LlmToolCall } from '../../core/ports';

/** A provider answered with an error; `message` is safe to show an admin (never contains the key). */
export class LlmProviderError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message);
  }
}

type Fetch = (input: string, init: RequestInit) => Promise<Response>;
const TIMEOUT_MS = 60_000;

/** Joins a base URL and a path without doubling or dropping slashes. */
export const joinUrl = (base: string, path: string) => `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;

async function call(fetchFn: Fetch, url: string, init: RequestInit, signal?: AbortSignal): Promise<unknown> {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetchFn(url, { ...init, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  } catch (e) {
    const name = (e as Error)?.name;
    throw new LlmProviderError(name === 'TimeoutError' ? 'The provider did not answer in time' : 'Could not reach the provider', null);
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!res.ok) {
    const err = (body as { error?: { message?: unknown } | string } | null)?.error;
    const detail = typeof err === 'string' ? err : typeof err?.message === 'string' ? err.message : text.slice(0, 200);
    const msg = (detail || res.statusText).trim();
    throw new LlmProviderError((msg.startsWith(String(res.status)) ? msg : `${res.status}: ${msg}`).slice(0, 300), res.status);
  }
  return body;
}

const toOpenAiContent = (m: LlmMessage) =>
  typeof m.content === 'string'
    ? m.content
    : m.content.map((p) => (p.type === 'text' ? { type: 'text', text: p.text } : { type: 'image_url', image_url: { url: p.url } }));

const textOf = (m: LlmMessage) => (typeof m.content === 'string' ? m.content : m.content.map((p) => (p.type === 'text' ? p.text : '')).join(''));

/** Tool arguments arrive as a JSON string (OpenAI) or object (Anthropic); bad JSON becomes {} so the tool's own validation answers. */
function parseArgs(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

function toOpenAiMessage(m: LlmMessage) {
  if (m.role === 'tool') return { role: 'tool', tool_call_id: m.toolCallId, content: textOf(m) };
  if (m.role === 'assistant' && m.toolCalls?.length) {
    return { role: 'assistant', content: textOf(m) || null, tool_calls: m.toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.arguments) } })) };
  }
  return { role: m.role, content: toOpenAiContent(m) };
}

const OPENAI_COMPATIBLE_APIS = ['chat-completions', 'embeddings'];

/** OpenAI Chat Completions, embeddings and model list — Vercel AI Gateway, OpenRouter, OpenCode, OpenAI, Gemini, custom. */
export class OpenAiCompatibleClient implements LlmClient {
  constructor(
    private readonly config: LlmClientConfig,
    private readonly fetchFn: Fetch = fetch,
  ) {}

  private headers() {
    const h: Record<string, string> = { 'Content-Type': 'application/json', Authorization: `Bearer ${this.config.apiKey}` };
    // OpenRouter attributes requests to an app by these (optional).
    if (this.config.provider === 'OPENROUTER') h['X-Title'] = 'Azza';
    return h;
  }

  async chat(req: LlmChatRequest): Promise<LlmChatResult> {
    const body = (await call(
      this.fetchFn,
      joinUrl(this.config.baseUrl, 'chat/completions'),
      {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({
          model: req.model,
          messages: req.messages.map(toOpenAiMessage),
          ...(req.tools?.length && { tools: req.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })) }),
          ...(req.temperature !== undefined && { temperature: req.temperature }),
          ...(req.maxTokens !== undefined && { max_tokens: req.maxTokens }),
        }),
      },
      req.signal,
    )) as {
      choices?: { message?: { content?: unknown; tool_calls?: { id?: string; function?: { name?: string; arguments?: unknown } }[] } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    } | null;
    const message = body?.choices?.[0]?.message;
    const content = message?.content;
    const text = typeof content === 'string' ? content : Array.isArray(content) ? content.map((p) => (p as { text?: string }).text ?? '').join('') : '';
    const toolCalls: LlmToolCall[] = (message?.tool_calls ?? [])
      .filter((c) => c.function?.name)
      .map((c, i) => ({ id: c.id ?? `call_${i}`, name: c.function!.name!, arguments: parseArgs(c.function!.arguments) }));
    return { text, toolCalls, usage: { inputTokens: body?.usage?.prompt_tokens ?? 0, outputTokens: body?.usage?.completion_tokens ?? 0 } };
  }

  async embed(req: { model: string; input: string[]; signal?: AbortSignal }): Promise<LlmEmbedResult> {
    const body = (await call(
      this.fetchFn,
      joinUrl(this.config.baseUrl, 'embeddings'),
      { method: 'POST', headers: this.headers(), body: JSON.stringify({ model: req.model, input: req.input }) },
      req.signal,
    )) as { data?: { embedding?: number[]; index?: number }[]; usage?: { prompt_tokens?: number } } | null;
    const rows = [...(body?.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    if (rows.length !== req.input.length || rows.some((r) => !Array.isArray(r.embedding))) throw new LlmProviderError('The provider returned no embeddings', null);
    return { vectors: rows.map((r) => r.embedding as number[]), usage: { inputTokens: body?.usage?.prompt_tokens ?? 0, outputTokens: 0 } };
  }

  async transcribe(req: { model: string; file: { bytes: Uint8Array; fileName: string; contentType: string }; language?: string; signal?: AbortSignal }) {
    const form = new FormData();
    form.append('model', req.model);
    form.append('file', new Blob([req.file.bytes as Uint8Array<ArrayBuffer>], { type: req.file.contentType }), req.file.fileName);
    if (req.language) form.append('language', req.language);
    const body = (await call(this.fetchFn, joinUrl(this.config.baseUrl, 'audio/transcriptions'), { method: 'POST', headers: { Authorization: `Bearer ${this.config.apiKey}` }, body: form }, req.signal)) as {
      text?: unknown;
      usage?: { input_tokens?: number; output_tokens?: number };
    } | null;
    if (typeof body?.text !== 'string') throw new LlmProviderError('The provider returned no transcript', null);
    return { text: body.text, usage: { inputTokens: body.usage?.input_tokens ?? 0, outputTokens: body.usage?.output_tokens ?? 0 } };
  }

  async listModels(signal?: AbortSignal) {
    // OpenCode lists models outside its OpenAI-compatible path.
    const url = this.config.provider === 'OPENCODE' && /opencode\.ai\/inference\/openai\/v1\/?$/.test(this.config.baseUrl) ? 'https://opencode.ai/inference/v1/models' : joinUrl(this.config.baseUrl, 'models');
    const body = (await call(this.fetchFn, url, { method: 'GET', headers: this.headers() }, signal)) as { data?: { id?: unknown; name?: unknown; api?: unknown }[] } | null;
    return (body?.data ?? [])
      .filter((m): m is { id: string; name?: unknown; api?: unknown } => typeof m.id === 'string')
      // OpenCode tags each model with the API family that serves it; only Chat Completions and embeddings work through this client.
      .filter((m) => !m.api || typeof m.api !== 'object' || OPENAI_COMPATIBLE_APIS.some((k) => k in (m.api as object)))
      .map((m) => ({ id: m.id.replace(/^models\//, ''), name: typeof m.name === 'string' ? m.name : null }));
  }
}

const ANTHROPIC_VERSION = '2023-06-01';

/** Anthropic Messages API (native; no embeddings). */
export class AnthropicClient implements LlmClient {
  constructor(
    private readonly config: LlmClientConfig,
    private readonly fetchFn: Fetch = fetch,
  ) {}

  private headers() {
    return { 'Content-Type': 'application/json', 'x-api-key': this.config.apiKey, 'anthropic-version': ANTHROPIC_VERSION };
  }

  async chat(req: LlmChatRequest): Promise<LlmChatResult> {
    const system = req.messages.filter((m) => m.role === 'system').map((m) => (typeof m.content === 'string' ? m.content : m.content.map((p) => (p.type === 'text' ? p.text : '')).join(''))).join('\n\n');
    const parts = (m: LlmMessage) =>
      typeof m.content === 'string'
        ? m.content
        : m.content.map((p) => {
            if (p.type === 'text') return { type: 'text', text: p.text };
            const data = /^data:([^;]+);base64,(.*)$/.exec(p.url);
            return data ? { type: 'image', source: { type: 'base64', media_type: data[1], data: data[2] } } : { type: 'image', source: { type: 'url', url: p.url } };
          });
    // Tool results go back as tool_result blocks in a user turn; consecutive results share one turn.
    const messages: { role: 'user' | 'assistant'; content: unknown }[] = [];
    for (const m of req.messages) {
      if (m.role === 'system') continue;
      if (m.role === 'tool') {
        const block = { type: 'tool_result', tool_use_id: m.toolCallId, content: textOf(m) };
        const last = messages.at(-1);
        if (last?.role === 'user' && Array.isArray(last.content) && (last.content as { type?: string }[]).every((b) => b.type === 'tool_result')) (last.content as unknown[]).push(block);
        else messages.push({ role: 'user', content: [block] });
        continue;
      }
      if (m.role === 'assistant' && m.toolCalls?.length) {
        const text = textOf(m);
        messages.push({ role: 'assistant', content: [...(text ? [{ type: 'text', text }] : []), ...m.toolCalls.map((c) => ({ type: 'tool_use', id: c.id, name: c.name, input: c.arguments }))] });
        continue;
      }
      messages.push({ role: m.role, content: parts(m) });
    }
    const body = (await call(
      this.fetchFn,
      joinUrl(this.config.baseUrl, 'messages'),
      {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({
          model: req.model,
          max_tokens: req.maxTokens ?? 1024,
          messages,
          ...(system && { system }),
          ...(req.tools?.length && { tools: req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })) }),
          ...(req.temperature !== undefined && { temperature: req.temperature }),
        }),
      },
      req.signal,
    )) as { content?: { type?: string; text?: string; id?: string; name?: string; input?: unknown }[]; usage?: { input_tokens?: number; output_tokens?: number } } | null;
    const blocks = body?.content ?? [];
    const text = blocks.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('');
    const toolCalls: LlmToolCall[] = blocks.filter((b) => b.type === 'tool_use' && b.name).map((b, i) => ({ id: b.id ?? `toolu_${i}`, name: b.name!, arguments: parseArgs(b.input) }));
    return { text, toolCalls, usage: { inputTokens: body?.usage?.input_tokens ?? 0, outputTokens: body?.usage?.output_tokens ?? 0 } };
  }

  async embed(): Promise<LlmEmbedResult> {
    throw new LlmProviderError('Anthropic has no embeddings API; assign another provider to embeddings', null);
  }

  async transcribe(): Promise<{ text: string; usage: { inputTokens: number; outputTokens: number } }> {
    throw new LlmProviderError('Anthropic has no speech-to-text API; assign another provider to transcription', null);
  }

  async listModels(signal?: AbortSignal) {
    const body = (await call(this.fetchFn, joinUrl(this.config.baseUrl, 'models?limit=1000'), { method: 'GET', headers: this.headers() }, signal)) as {
      data?: { id?: unknown; display_name?: unknown }[];
    } | null;
    return (body?.data ?? [])
      .filter((m): m is { id: string; display_name?: unknown } => typeof m.id === 'string')
      .map((m) => ({ id: m.id, name: typeof m.display_name === 'string' ? m.display_name : null }));
  }
}

export class HttpLlmClientFactory implements LlmClientFactory {
  constructor(private readonly fetchFn: Fetch = fetch) {}
  create(config: LlmClientConfig): LlmClient {
    return config.provider === 'ANTHROPIC' ? new AnthropicClient(config, this.fetchFn) : new OpenAiCompatibleClient(config, this.fetchFn);
  }
}

/** Deterministic client for tests and keyless development: echoes the last user message, embeds by character codes. */
export class FakeLlmClient implements LlmClient {
  calls: LlmChatRequest[] = [];
  constructor(private readonly opts: { fail?: string; failStatus?: number; dimensions?: number; models?: string[] } = {}) {}

  async chat(req: LlmChatRequest): Promise<LlmChatResult> {
    this.calls.push(req);
    if (this.opts.fail) throw new LlmProviderError(this.opts.fail, this.opts.failStatus ?? 500);
    const last = [...req.messages].reverse().find((m) => m.role === 'user');
    const text = typeof last?.content === 'string' ? last.content : (last?.content.map((p) => (p.type === 'text' ? p.text : '[image]')).join(' ') ?? '');
    return { text: `echo: ${text}`, usage: { inputTokens: text.length, outputTokens: text.length + 6 } };
  }

  async embed(req: { model: string; input: string[] }): Promise<LlmEmbedResult> {
    if (this.opts.fail) throw new LlmProviderError(this.opts.fail, this.opts.failStatus ?? 500);
    const dims = this.opts.dimensions ?? 8;
    const vectors = req.input.map((s) => Array.from({ length: dims }, (_, i) => (s.charCodeAt(i % Math.max(s.length, 1)) || 0) / 255));
    return { vectors, usage: { inputTokens: req.input.join('').length, outputTokens: 0 } };
  }

  async transcribe(req: { file: { bytes: Uint8Array; fileName: string } }) {
    if (this.opts.fail) throw new LlmProviderError(this.opts.fail, this.opts.failStatus ?? 500);
    const text = new TextDecoder().decode(req.file.bytes);
    return { text, usage: { inputTokens: 0, outputTokens: text.length } };
  }

  async listModels() {
    if (this.opts.fail) throw new LlmProviderError(this.opts.fail, 401);
    return (this.opts.models ?? ['fake-small', 'fake-large']).map((id) => ({ id, name: null }));
  }
}
