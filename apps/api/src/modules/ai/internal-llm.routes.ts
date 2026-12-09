import { timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';
import { z } from 'zod';
import { AppError } from '../../core/errors';
import type { LlmContentPart, LlmMessage } from '../../core/ports';
import type { AiGateway } from './ai-gateway';

const part = z.union([
  z.object({ type: z.literal('text'), text: z.string() }),
  z.object({ type: z.literal('image_url'), image_url: z.union([z.string(), z.object({ url: z.string() })]) }),
]);
const body = z.object({
  model: z.string().optional(),
  messages: z
    .array(z.object({ role: z.enum(['system', 'user', 'assistant']), content: z.union([z.string(), z.array(part)]) }))
    .min(1)
    .max(50),
  max_tokens: z.number().int().positive().max(16_000).optional(),
  max_completion_tokens: z.number().int().positive().max(16_000).optional(),
  temperature: z.number().min(0).max(2).optional(),
});

const sameToken = (given: string, expected: string) => {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};

const toMessage = (m: z.infer<typeof body>['messages'][number]): LlmMessage => ({
  role: m.role,
  content:
    typeof m.content === 'string'
      ? m.content
      : m.content.map((p): LlmContentPart => (p.type === 'text' ? { type: 'text', text: p.text } : { type: 'image', url: typeof p.image_url === 'string' ? p.image_url : p.image_url.url })),
});

const openAiError = (status: number, message: string, type: string) => Response.json({ error: { message, type } }, { status });

/**
 * Mounted at /internal/llm/v1, before the session middleware: an OpenAI-compatible Chat Completions endpoint for the
 * internal converter service (MarkItDown OCR). Authenticated with CONVERTER_TOKEN; every call runs as the OCR task through
 * the gateway, so the admin's model, backup, budget and usage log apply. Not mounted at all without a token.
 */
export function internalLlmRoutes(gateway: Pick<AiGateway, 'chat'>, token: string) {
  return new Hono()
    .use('*', async (c, next) => {
      const auth = c.req.header('Authorization') ?? '';
      if (!sameToken(auth, `Bearer ${token}`)) return openAiError(401, 'Unauthorized', 'authentication_error');
      await next();
    })
    .post('/chat/completions', async (c) => {
      const parsed = body.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return openAiError(400, 'Invalid request', 'invalid_request_error');
      const req = parsed.data;
      try {
        const r = await gateway.chat('OCR', { messages: req.messages.map(toMessage), maxTokens: req.max_completion_tokens ?? req.max_tokens ?? 4096, temperature: req.temperature }, { userId: null });
        return c.json({
          id: `azza-${crypto.randomUUID()}`,
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model: r.model,
          choices: [{ index: 0, message: { role: 'assistant', content: r.text }, finish_reason: 'stop' }],
          usage: { prompt_tokens: r.usage.inputTokens, completion_tokens: r.usage.outputTokens, total_tokens: r.usage.inputTokens + r.usage.outputTokens },
        });
      } catch (e) {
        if (e instanceof AppError) return openAiError(e.status === 429 ? 429 : e.status >= 500 ? 502 : 400, e.message, e.code);
        throw e;
      }
    });
}
