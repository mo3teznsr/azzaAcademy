import { Hono } from 'hono';
import { z } from 'zod';
import { breakoutBroadcastInput, breakoutCreateInput, classLocksInput, classPollInput, classPollVoteInput, waitingRoomInput, whiteboardControlInput } from '@azza/shared';
import { currentUser, requireAuth, requireRole } from '../../http/middleware';
import type { AppEnv } from '../../http/types';
import { validate } from '../../http/validate';
import type { ClassroomService } from './classroom.service';
import type { RecapService } from './recap.service';

const roomQuery = z.object({ room: z.coerce.number().int().min(1).max(20).optional() });

/** Mounted at /api/v1/sessions — live-class tools under /:id/classroom/… (hosts: host or admin observer). */
export function classroomRoutes(service: ClassroomService, recaps: RecapService) {
  const host = requireRole('TEACHER', 'ADMIN');
  return new Hono<AppEnv>()
    .use('*', requireAuth)
    .get('/:id/classroom', async (c) => c.json(await service.snapshot(c.req.param('id'), currentUser(c))))
    .post('/:id/classroom/mute-all', host, async (c) => c.json(await service.muteAll(c.req.param('id'), currentUser(c))))
    .put('/:id/classroom/locks', host, validate('json', classLocksInput), async (c) => c.json(await service.setLocks(c.req.param('id'), c.req.valid('json'), currentUser(c))))
    .put('/:id/classroom/waiting-room', host, validate('json', waitingRoomInput), async (c) => c.json(await service.setWaitingRoom(c.req.param('id'), c.req.valid('json').enabled, currentUser(c))))
    .post('/:id/classroom/waiting/:userId/admit', host, async (c) => c.json(await service.admit(c.req.param('id'), c.req.param('userId'), currentUser(c))))
    .post('/:id/classroom/waiting/:userId/deny', host, async (c) => c.json(await service.deny(c.req.param('id'), c.req.param('userId'), currentUser(c))))
    .post('/:id/classroom/whiteboard', host, validate('json', whiteboardControlInput), async (c) => c.json(await service.controlBoard(c.req.param('id'), c.req.valid('json'), currentUser(c))))
    .post('/:id/classroom/polls', host, validate('json', classPollInput), async (c) => c.json(await service.createPoll(c.req.param('id'), c.req.valid('json'), currentUser(c)), 201))
    .post('/:id/classroom/polls/:pollId/vote', validate('json', classPollVoteInput), async (c) =>
      c.json(await service.vote(c.req.param('id'), c.req.param('pollId'), c.req.valid('json').optionIndex, currentUser(c))),
    )
    .post('/:id/classroom/polls/:pollId/close', host, async (c) => c.json(await service.closePoll(c.req.param('id'), c.req.param('pollId'), currentUser(c))))
    .post('/:id/classroom/breakouts', host, validate('json', breakoutCreateInput), async (c) => c.json(await service.openBreakouts(c.req.param('id'), c.req.valid('json'), currentUser(c)), 201))
    .post('/:id/classroom/breakouts/join', validate('query', roomQuery), async (c) => c.json(await service.joinBreakout(c.req.param('id'), c.req.valid('query').room ?? null, currentUser(c))))
    .post('/:id/classroom/breakouts/broadcast', host, validate('json', breakoutBroadcastInput), async (c) =>
      c.json(await service.broadcastToBreakouts(c.req.param('id'), c.req.valid('json').message, currentUser(c))),
    )
    .post('/:id/classroom/breakouts/close', host, async (c) => c.json(await service.closeBreakouts(c.req.param('id'), currentUser(c))))
    .get('/:id/recap', host, async (c) => {
      await service.snapshot(c.req.param('id'), currentUser(c)); // access check
      return c.json(await recaps.view(c.req.param('id')));
    });
}
