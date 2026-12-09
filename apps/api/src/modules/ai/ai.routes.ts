import { Hono } from 'hono';
import { z } from 'zod';
import { AI_TASKS, aiAssignmentInput, aiCredentialInput, aiCredentialPatch, aiLimitsInput, aiPlaygroundInput } from '@azza/shared';
import { currentUser, requireRole } from '../../http/middleware';
import type { AppEnv } from '../../http/types';
import { validate } from '../../http/validate';
import type { AiSettingsService } from './ai-settings.service';

const task = z.enum(AI_TASKS);

/** Mounted at /api/v1/admin/ai (admins only). */
export function adminAiRoutes(service: AiSettingsService) {
  return new Hono<AppEnv>()
    .use('*', requireRole('ADMIN'))
    .get('/', async (c) => c.json(await service.view()))
    .post('/credentials', validate('json', aiCredentialInput), async (c) => c.json(await service.createCredential(c.req.valid('json'), currentUser(c)), 201))
    .patch('/credentials/:id', validate('json', aiCredentialPatch), async (c) => c.json(await service.updateCredential(c.req.param('id'), c.req.valid('json'), currentUser(c))))
    .delete('/credentials/:id', async (c) => {
      await service.deleteCredential(c.req.param('id'), currentUser(c));
      return c.body(null, 204);
    })
    .post('/credentials/:id/test', async (c) => c.json(await service.testCredential(c.req.param('id'))))
    .get('/credentials/:id/models', async (c) => c.json({ items: await service.models(c.req.param('id')) }))
    .put('/assignments/:task', validate('json', aiAssignmentInput), async (c) => c.json(await service.assign(task.parse(c.req.param('task')), c.req.valid('json'), currentUser(c))))
    .delete('/assignments/:task', async (c) => {
      await service.unassign(task.parse(c.req.param('task')), currentUser(c));
      return c.body(null, 204);
    })
    .put('/limits', validate('json', aiLimitsInput), async (c) => c.json(await service.saveLimits(c.req.valid('json'), currentUser(c))))
    .post('/playground', validate('json', aiPlaygroundInput), async (c) => c.json(await service.playground(c.req.valid('json'), currentUser(c))));
}
