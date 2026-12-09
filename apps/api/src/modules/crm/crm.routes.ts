import { Hono, type Context } from 'hono';
import { getConnInfo } from '@hono/node-server/conninfo';
import { z } from 'zod';
import { crmAgentSettingsInput, crmCannedInput, crmContactPatch, crmConversationPatch, crmConversationsQuery, crmNoteInput, crmReplyInput, crmTemplateInput, crmWidgetMessageInput, crmWidgetStartInput } from '@azza/shared';
import { currentUser, requireRole } from '../../http/middleware';
import type { AppEnv } from '../../http/types';
import { validate } from '../../http/validate';
import { parseMetaWebhook, verifyMetaSignature } from '../../infrastructure/messaging/meta';
import type { CrmService } from './crm.service';
import type { CrmAgentService } from './agent/crm-agent.service';

/** Mounted at /api/v1/admin/crm (admins). */
export function adminCrmRoutes(crm: CrmService, agent?: CrmAgentService) {
  return new Hono<AppEnv>()
    .use('*', requireRole('ADMIN'))
    .get('/', async (c) => c.json(await crm.overview(currentUser(c))))
    .get('/conversations', validate('query', crmConversationsQuery), async (c) => c.json(await crm.list(c.req.valid('query'), currentUser(c))))
    .get('/conversations/:id', async (c) => {
      const d = await crm.detail(c.req.param('id'));
      await crm.markRead(c.req.param('id'));
      return c.json(d);
    })
    .patch('/conversations/:id', validate('json', crmConversationPatch), async (c) => c.json(await crm.updateConversation(c.req.param('id'), c.req.valid('json'), currentUser(c))))
    .post('/conversations/:id/reply', validate('json', crmReplyInput), async (c) => c.json(await crm.reply(c.req.param('id'), c.req.valid('json').body, { type: 'AGENT', staff: currentUser(c) }), 201))
    .post('/conversations/:id/template', validate('json', crmTemplateInput), async (c) => c.json(await crm.sendTemplate(c.req.param('id'), c.req.valid('json'), currentUser(c)), 201))
    .patch('/contacts/:id', validate('json', crmContactPatch), async (c) => {
      const b = c.req.valid('json');
      await crm.updateContact(c.req.param('id'), { ...b, email: b.email === undefined ? undefined : b.email, phone: b.phone === undefined ? undefined : b.phone, userId: b.userId === undefined ? undefined : b.userId }, currentUser(c));
      return c.json({ ok: true });
    })
    .post('/contacts/:id/notes', validate('json', crmNoteInput), async (c) => c.json(await crm.addNote(c.req.param('id'), c.req.valid('json').body, currentUser(c)), 201))
    .get('/agent', async (c) => {
      if (!agent) return c.json({ error: { code: 'NOT_FOUND', message: 'The AI agent is not available' } }, 404);
      return c.json({ ...(await agent.settings()), configured: await agent.configured() });
    })
    .put('/agent', validate('json', crmAgentSettingsInput), async (c) => {
      if (!agent) return c.json({ error: { code: 'NOT_FOUND', message: 'The AI agent is not available' } }, 404);
      return c.json(await agent.saveSettings(c.req.valid('json'), currentUser(c)));
    })
    .post('/conversations/:id/ai/:action{pause|resume|draft}', async (c) => {
      if (!agent) return c.json({ error: { code: 'NOT_FOUND', message: 'The AI agent is not available' } }, 404);
      const id = c.req.param('id');
      const action = c.req.param('action');
      if (action === 'draft') return c.json(await agent.draftNow(id));
      if (action === 'pause') await agent.pause(id, currentUser(c));
      else await agent.resume(id, currentUser(c));
      return c.json(await crm.detail(id));
    })
    .get('/canned', async (c) => c.json({ items: await crm.canned() }))
    .post('/canned', validate('json', crmCannedInput), async (c) => c.json(await crm.addCanned(c.req.valid('json').title, c.req.valid('json').body, currentUser(c)), 201))
    .delete('/canned/:id', async (c) => {
      await crm.deleteCanned(c.req.param('id'));
      return c.body(null, 204);
    });
}

const tokenHeader = (c: Context) => c.req.header('X-Chat-Token') ?? '';
const afterQuery = z.object({ after: z.iso.datetime().optional() });

/** The client address for rate limits: the configured proxy header, else the socket's address. */
export function clientIp(c: Context, header?: string): string {
  const fromHeader = header ? c.req.header(header)?.split(',')[0]?.trim() : undefined;
  if (fromHeader) return fromHeader;
  try {
    return getConnInfo(c).remote.address ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

/** Mounted at /api/v1/crm/widget — the website chat bubble (public; the visitor holds a secret token, sent as X-Chat-Token). */
export function crmWidgetRoutes(crm: CrmService, ipHeader?: string) {
  return new Hono<AppEnv>()
    .post('/start', validate('json', crmWidgetStartInput), async (c) => c.json(await crm.widgetStart(c.req.valid('json'), clientIp(c, ipHeader)), 201))
    .post('/messages', validate('json', crmWidgetMessageInput), async (c) => c.json(await crm.widgetSend(tokenHeader(c), c.req.valid('json').text, clientIp(c, ipHeader))))
    .get('/messages', validate('query', afterQuery), async (c) => {
      c.header('Cache-Control', 'no-store');
      const after = c.req.valid('query').after;
      return c.json(await crm.widgetMessages(tokenHeader(c), after ? new Date(after) : undefined));
    });
}

/**
 * Mounted at /api/webhooks/meta (before the session middleware). GET answers Meta's subscription handshake; POST takes
 * WhatsApp, Page (Messenger) and Instagram deliveries, signed with X-Hub-Signature-256 over the raw body.
 */
export function metaWebhookRoutes(crm: CrmService, cfg: { appSecret?: string; verifyToken?: string }) {
  return new Hono()
    .get('/', (c) => {
      const ok = c.req.query('hub.mode') === 'subscribe' && !!cfg.verifyToken && c.req.query('hub.verify_token') === cfg.verifyToken;
      return ok ? c.text(c.req.query('hub.challenge') ?? '') : c.text('Forbidden', 403);
    })
    .post('/', async (c) => {
      if (!cfg.appSecret) return c.text('Meta is not configured', 503);
      const raw = await c.req.text();
      if (!verifyMetaSignature(raw, c.req.header('X-Hub-Signature-256'), cfg.appSecret)) return c.text('Bad signature', 401);
      let body: unknown;
      try {
        body = JSON.parse(raw);
      } catch {
        // Signed but unreadable: acknowledge so Meta doesn't retry for days.
        return c.text('ok');
      }
      const { messages, statuses } = parseMetaWebhook(body);
      for (const m of messages) await crm.inbound(m).catch((e) => console.error('[meta] inbound failed', e));
      for (const s of statuses) await crm.statusUpdate(s).catch((e) => console.error('[meta] status failed', e));
      return c.text('ok');
    });
}
