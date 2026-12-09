import { Hono } from 'hono';
import { assistantMessageInput, assistantRatingInput, type AssistantActionView, type AssistantMessageView, type AssistantThreadView } from '@azza/shared';
import { currentUser, requireAuth } from '../../http/middleware';
import type { AppEnv, CurrentUser } from '../../http/types';
import { validate } from '../../http/validate';
import type { ActionRow, MessageRow, ThreadRow } from './assistant.repository';
import type { AssistantService } from './assistant.service';
import type { ToolContext } from './assistant-tool';

export const threadView = (t: ThreadRow): AssistantThreadView => ({ id: t.id, title: t.title, updatedAt: t.updatedAt.toISOString() });
export const messageView = (m: MessageRow): AssistantMessageView => ({
  id: m.id,
  role: m.role,
  content: m.content,
  tools: (m.toolCalls ?? []).map((c) => c.name),
  toolName: m.toolName,
  citations: m.citations ?? [],
  rating: m.rating,
  createdAt: m.createdAt.toISOString(),
});
export const actionView = (a: ActionRow): AssistantActionView => ({ id: a.id, tool: a.tool, summary: a.summary, status: a.status, expiresAt: a.expiresAt.toISOString(), error: a.error });

const asToolUser = (u: CurrentUser): ToolContext['user'] => ({ id: u.id, role: u.role, name: u.name, email: u.email, locale: u.locale, timezone: u.timezone });

/** Mounted at /api/v1/assistant (any signed-in user; tools depend on the role). */
export function assistantRoutes(service: AssistantService) {
  return new Hono<AppEnv>()
    .use('*', requireAuth)
    .get('/threads', async (c) => c.json({ items: (await service.threads(asToolUser(currentUser(c)))).map(threadView) }))
    .get('/threads/:id', async (c) => {
      const r = await service.thread(c.req.param('id'), asToolUser(currentUser(c)));
      return c.json({ thread: threadView(r.thread), messages: r.messages.map(messageView), pendingActions: r.pendingActions.map(actionView) });
    })
    .delete('/threads/:id', async (c) => {
      await service.deleteThread(c.req.param('id'), asToolUser(currentUser(c)));
      return c.body(null, 204);
    })
    .post('/messages', validate('json', assistantMessageInput), async (c) => {
      const b = c.req.valid('json');
      const r = await service.send(b.threadId ?? null, b.text, asToolUser(currentUser(c)));
      return c.json({ thread: threadView(r.thread), messages: r.messages.map(messageView), pendingActions: r.pendingActions.map(actionView) });
    })
    .put('/messages/:id/rating', validate('json', assistantRatingInput), async (c) => {
      await service.rate(c.req.param('id'), c.req.valid('json').rating, asToolUser(currentUser(c)));
      return c.body(null, 204);
    })
    .post('/actions/:id/confirm', async (c) => {
      const r = await service.confirm(c.req.param('id'), asToolUser(currentUser(c)));
      return c.json({ action: actionView(r.action), message: messageView(r.message) });
    })
    .post('/actions/:id/cancel', async (c) => c.json(actionView(await service.cancel(c.req.param('id'), asToolUser(currentUser(c))))));
}
