import {
  CLASS_REACTIONS,
  SOCKET_EVENTS,
  breakoutCreateInput,
  type BreakoutCreateInput,
  type BreakoutEvent,
  type ClassPollInput,
  type ClassPollView,
  type ClassroomStateEvent,
  type Role,
  type WbEvent,
  type WbStroke,
  type WhiteboardControlInput,
  classPollInput,
  wbStrokeInput,
} from '@azza/shared';
import { BusinessRuleError, ForbiddenError, NotFoundError } from '../../core/errors';
import type { Clock, FileStorage, RealtimeBroadcaster, VideoProvider } from '../../core/ports';
import type { ClassroomState } from '../sessions/classroom-state';
import type { SessionCore } from '../sessions/session.repository';
import type { SessionService } from '../sessions/session.service';
import { assignRooms, type BreakoutStore } from './breakouts';
import type { PollRepository, PollRow, VoteRow } from './poll.repository';
import { whiteboardSvg, type WhiteboardStore } from './whiteboard';

type Actor = { id: string; name: string; role: Role; email?: string };

/** Saves a class file for a batch (the content service, as the batch teacher). */
export type SaveMaterial = (batchId: string, sessionId: string, title: string, url: string, teacherId: string) => Promise<unknown>;

const REACTION_GAP_MS = 800;

/**
 * Live-class tools on top of SessionService: mute all, mic/camera locks, the waiting room, reactions, the whiteboard,
 * polls and breakout rooms. Every action re-checks the user's role in the session; host actions need host or observer.
 */
export class ClassroomService {
  private readonly lastReaction = new Map<string, number>();

  constructor(
    private readonly sessions: Pick<SessionService, 'access' | 'hostIdsOf' | 'studentSources'>,
    private readonly state: ClassroomState,
    private readonly board: WhiteboardStore,
    private readonly breakouts: BreakoutStore,
    private readonly polls: PollRepository,
    private readonly video: VideoProvider,
    private readonly realtime: RealtimeBroadcaster,
    private readonly clock: Clock,
    private readonly storage: Pick<FileStorage, 'save'> | null,
    private readonly saveMaterial: SaveMaterial | null,
  ) {}

  // ───────── state ─────────

  private stateEvent(sessionId: string): ClassroomStateEvent {
    const locks = this.state.locksOf(sessionId);
    return {
      sessionId,
      micsLocked: locks.mics,
      camsLocked: locks.cams,
      waitingRoom: this.state.isWaitingRoom(sessionId),
      studentsCanDraw: this.board.has(sessionId) ? this.board.get(sessionId).studentsCanDraw : false,
      breakoutsOpen: !!this.breakouts.get(sessionId),
    };
  }

  private broadcastState(sessionId: string) {
    const e = this.stateEvent(sessionId);
    this.realtime.toSession(sessionId, SOCKET_EVENTS.CLASSROOM_STATE, e);
    return e;
  }

  private sendWaiting(s: SessionCore) {
    const waiting = this.state.waitingList(s.id).map((w) => ({ userId: w.userId, name: w.name, since: w.since.toISOString() }));
    for (const id of this.sessions.hostIdsOf(s)) this.realtime.toUser(id, SOCKET_EVENTS.WAITING_LIST, { sessionId: s.id, waiting });
    return waiting;
  }

  private async host(sessionId: string, user: Actor) {
    const { session } = await this.sessions.access(sessionId, user, ['host', 'observer']);
    return session;
  }

  private async live(sessionId: string, user: Actor) {
    const s = await this.host(sessionId, user);
    if (s.status !== 'LIVE') throw new BusinessRuleError('The session is not live', 'SESSION_NOT_LIVE');
    return s;
  }

  /** Everything a client needs on joining (and after a reconnect). */
  async snapshot(sessionId: string, user: Actor) {
    const { session, role } = await this.sessions.access(sessionId, user);
    const isHost = role !== 'student';
    const b = this.breakouts.get(sessionId);
    return {
      state: this.stateEvent(sessionId),
      whiteboard: this.board.get(sessionId),
      polls: await this.pollViews(sessionId, user.id, isHost),
      breakout: b ? { open: true, endsAt: b.endsAt?.toISOString() ?? null, room: this.breakouts.roomOf(sessionId, user.id)?.number ?? null, rooms: isHost ? b.rooms.map(({ number, members }) => ({ number, members })) : undefined } : { open: false },
      waiting: isHost ? this.state.waitingList(sessionId).map((w) => ({ userId: w.userId, name: w.name, since: w.since.toISOString() })) : undefined,
      role,
      roomName: session.roomName,
    };
  }

  // ───────── host controls ─────────

  /** Mutes every student's published tracks now (they can unmute if allowed to speak, unless mics are locked). */
  async muteAll(sessionId: string, user: Actor) {
    const s = await this.live(sessionId, user);
    const people = await this.video.listParticipants(s.roomName);
    const students = people.filter((p) => p.role === 'student' && p.identity !== user.id);
    await Promise.all(students.map((p) => this.video.muteParticipant(s.roomName, p.identity).catch(() => undefined)));
    return { muted: students.length };
  }

  /** Locks or unlocks students' mics and cameras; the floor stays with whoever had it, minus the locked source. */
  async setLocks(sessionId: string, patch: { mics?: boolean; cams?: boolean }, user: Actor) {
    const s = await this.live(sessionId, user);
    const before = this.state.locksOf(sessionId);
    this.state.setLocks(sessionId, patch);
    const speakers = new Set(this.state.speakersOf(sessionId));
    for (const id of speakers) await this.video.setPublishSources(s.roomName, id, this.sessions.studentSources(sessionId, id)).catch(() => undefined);
    if (patch.mics && !before.mics) await this.muteAll(sessionId, user);
    return this.broadcastState(sessionId);
  }

  async setWaitingRoom(sessionId: string, enabled: boolean, user: Actor) {
    const s = await this.host(sessionId, user);
    this.state.setWaitingRoom(sessionId, enabled);
    if (!enabled) {
      // Turning it off lets everyone waiting in.
      for (const w of this.state.waitingList(sessionId)) {
        this.state.admit(sessionId, w.userId);
        this.realtime.toUser(w.userId, SOCKET_EVENTS.WAITING_ADMITTED, { sessionId });
      }
    }
    this.sendWaiting(s);
    return this.broadcastState(sessionId);
  }

  async admit(sessionId: string, userId: string | 'all', user: Actor) {
    const s = await this.host(sessionId, user);
    const ids = userId === 'all' ? this.state.waitingList(sessionId).map((w) => w.userId) : [userId];
    for (const id of ids) {
      this.state.admit(sessionId, id);
      this.realtime.toUser(id, SOCKET_EVENTS.WAITING_ADMITTED, { sessionId });
    }
    return { waiting: this.sendWaiting(s) };
  }

  async deny(sessionId: string, userId: string, user: Actor) {
    const s = await this.host(sessionId, user);
    this.state.removeWaiting(sessionId, userId);
    this.realtime.toUser(userId, SOCKET_EVENTS.WAITING_DENIED, { sessionId });
    return { waiting: this.sendWaiting(s) };
  }

  // ───────── reactions ─────────

  async react(sessionId: string, emoji: unknown, user: Actor) {
    await this.sessions.access(sessionId, user, ['host', 'student']);
    if (typeof emoji !== 'string' || !(CLASS_REACTIONS as readonly string[]).includes(emoji)) throw new BusinessRuleError('Unknown reaction', 'VALIDATION');
    const key = `${sessionId}:${user.id}`;
    const now = this.clock.now().getTime();
    if (now - (this.lastReaction.get(key) ?? 0) < REACTION_GAP_MS) return { sent: false };
    this.lastReaction.set(key, now);
    this.realtime.toSession(sessionId, SOCKET_EVENTS.REACTION, { sessionId, userId: user.id, name: user.name, emoji, at: new Date(now).toISOString() });
    return { sent: true };
  }

  // ───────── whiteboard ─────────

  async draw(sessionId: string, raw: unknown, user: Actor) {
    const { role } = await this.sessions.access(sessionId, user, ['host', 'student', 'observer']);
    if (role === 'student' && !this.board.get(sessionId).studentsCanDraw) throw new ForbiddenError('The host has not opened the whiteboard to students');
    const parsed = wbStrokeInput.safeParse(raw);
    if (!parsed.success) throw new BusinessRuleError('Invalid stroke', 'VALIDATION');
    const stroke: WbStroke = { ...parsed.data, userId: user.id };
    const page = this.board.draw(sessionId, stroke);
    if (page === null) throw new BusinessRuleError('This page is full; add a new page', 'WHITEBOARD_FULL');
    this.emitBoard({ sessionId, type: 'draw', page, stroke });
    return { page };
  }

  async undo(sessionId: string, user: Actor) {
    await this.sessions.access(sessionId, user);
    const r = this.board.undo(sessionId, user.id);
    if (r) this.emitBoard({ sessionId, type: 'undo', page: r.page, strokeId: r.strokeId });
    return r;
  }

  async controlBoard(sessionId: string, input: WhiteboardControlInput, user: Actor) {
    await this.host(sessionId, user);
    switch (input.action) {
      case 'clear':
        this.board.clear(sessionId, input.page);
        this.emitBoard({ sessionId, type: 'clear', page: input.page });
        return this.board.get(sessionId);
      case 'page':
        this.board.setPage(sessionId, input.page);
        break;
      case 'addPage':
        if (!this.board.addPage(sessionId, input.background ?? null)) throw new BusinessRuleError('The whiteboard has the most pages it can hold', 'WHITEBOARD_FULL');
        break;
      case 'drawing':
        this.board.setStudentsCanDraw(sessionId, input.studentsCanDraw);
        this.broadcastState(sessionId);
        break;
    }
    const state = this.board.get(sessionId);
    this.emitBoard({ sessionId, type: 'state', state });
    return state;
  }

  private emitBoard(e: WbEvent) {
    this.realtime.toSession(e.sessionId, SOCKET_EVENTS.WB_EVENT, e);
  }

  // ───────── polls ─────────

  private view(p: PollRow, votes: VoteRow[], viewerId: string, isHost: boolean): ClassPollView {
    const mine = votes.filter((v) => v.pollId === p.id);
    const counts = p.options.map((_, i) => mine.filter((v) => v.optionIndex === i).length);
    return {
      id: p.id,
      question: p.question,
      options: p.options,
      anonymous: p.anonymous,
      status: p.status,
      counts,
      total: mine.length,
      myVote: mine.find((v) => v.userId === viewerId)?.optionIndex ?? null,
      ...(isHost && !p.anonymous && { voters: p.options.map((_, i) => mine.filter((v) => v.optionIndex === i).map((v) => v.name)) }),
      createdAt: p.createdAt.toISOString(),
    };
  }

  async pollViews(sessionId: string, viewerId: string, isHost: boolean) {
    const list = await this.polls.list(sessionId);
    const votes = await this.polls.votes(list.map((p) => p.id));
    return list.map((p) => this.view(p, votes, viewerId, isHost));
  }

  /** Counts go to everyone; who voted for what stays with the hosts (non-anonymous polls). */
  private async broadcastPoll(s: SessionCore, pollId: string) {
    const p = (await this.polls.get(pollId))!;
    const votes = await this.polls.votes([pollId]);
    this.realtime.toSession(s.id, SOCKET_EVENTS.POLL_UPDATE, { sessionId: s.id, poll: { ...this.view(p, votes, '', false), myVote: null } });
    for (const id of this.sessions.hostIdsOf(s)) this.realtime.toUser(id, SOCKET_EVENTS.POLL_UPDATE, { sessionId: s.id, poll: this.view(p, votes, id, true) });
  }

  async createPoll(sessionId: string, raw: ClassPollInput, user: Actor) {
    const s = await this.live(sessionId, user);
    const input = classPollInput.parse(raw);
    const p = await this.polls.create({ sessionId, question: input.question, options: input.options, anonymous: input.anonymous, createdById: user.id });
    await this.broadcastPoll(s, p.id);
    return this.view(p, [], user.id, true);
  }

  async vote(sessionId: string, pollId: string, optionIndex: number, user: Actor) {
    const { session } = await this.sessions.access(sessionId, user, ['student', 'host']);
    const p = await this.polls.get(pollId);
    if (!p || p.sessionId !== sessionId) throw new NotFoundError('Poll', pollId);
    if (p.status !== 'OPEN') throw new BusinessRuleError('This poll is closed', 'POLL_CLOSED');
    if (optionIndex < 0 || optionIndex >= p.options.length) throw new BusinessRuleError('Pick one of the options', 'VALIDATION');
    await this.polls.vote(pollId, user.id, optionIndex);
    await this.broadcastPoll(session, pollId);
    return { ok: true };
  }

  async closePoll(sessionId: string, pollId: string, user: Actor) {
    const s = await this.host(sessionId, user);
    const p = await this.polls.get(pollId);
    if (!p || p.sessionId !== sessionId) throw new NotFoundError('Poll', pollId);
    await this.polls.close(pollId, this.clock.now());
    await this.broadcastPoll(s, pollId);
    return { ok: true };
  }

  // ───────── breakout rooms ─────────

  async openBreakouts(sessionId: string, raw: BreakoutCreateInput, user: Actor) {
    const s = await this.live(sessionId, user);
    const input = breakoutCreateInput.parse(raw);
    const people = await this.video.listParticipants(s.roomName);
    const students = people.filter((p) => p.role === 'student').map((p) => ({ userId: p.identity, name: p.name }));
    if (students.length < 2) throw new BusinessRuleError('At least two students must be in the class', 'BREAKOUT_TOO_FEW');
    const rooms = assignRooms(students, Math.min(input.rooms, students.length), input.assignments, s.roomName);
    const endsAt = input.minutes ? new Date(this.clock.now().getTime() + input.minutes * 60_000) : null;
    const timer = endsAt ? setTimeout(() => void this.closeBreakoutsInternal(s).catch(() => undefined), input.minutes! * 60_000) : null;
    timer?.unref?.();
    this.breakouts.open(sessionId, { rooms, endsAt, timer });
    for (const r of rooms) {
      await this.video.ensureRoom(r.roomName, { emptyTimeoutSec: 5 * 60, maxParticipants: r.members.length + 5 }).catch(() => undefined);
      for (const m of r.members) this.realtime.toUser(m.userId, SOCKET_EVENTS.BREAKOUT_UPDATE, { sessionId, type: 'opened', room: r.number, endsAt: endsAt?.toISOString() ?? null } satisfies BreakoutEvent);
    }
    const view = rooms.map(({ number, members }) => ({ number, members }));
    for (const id of this.sessions.hostIdsOf(s)) this.realtime.toUser(id, SOCKET_EVENTS.BREAKOUT_UPDATE, { sessionId, type: 'opened', room: null, endsAt: endsAt?.toISOString() ?? null, rooms: view } satisfies BreakoutEvent);
    this.broadcastState(sessionId);
    return { rooms: view, endsAt: endsAt?.toISOString() ?? null };
  }

  /** A LiveKit ticket for the user's breakout room (hosts pick any room). */
  async joinBreakout(sessionId: string, room: number | null, user: Actor) {
    const { session, role } = await this.sessions.access(sessionId, user);
    const b = this.breakouts.get(sessionId);
    if (!b) throw new BusinessRuleError('Breakout rooms are closed', 'BREAKOUT_CLOSED');
    const target = role === 'student' ? this.breakouts.roomOf(sessionId, user.id) : b.rooms.find((r) => r.number === room);
    if (!target) throw new NotFoundError('Breakout room');
    const locks = this.state.locksOf(sessionId);
    // In a breakout everyone talks, unless the host locked mics or cameras.
    const sources = role === 'student' ? [...(locks.mics ? [] : ['microphone' as const]), ...(locks.cams ? [] : ['camera' as const])] : (['microphone', 'camera', 'screen'] as const).slice();
    const token = await this.video.createJoinToken({
      roomName: target.roomName,
      identity: user.id,
      name: user.name,
      canPublish: sources.length > 0,
      canPublishData: true,
      isHost: role !== 'student',
      hidden: role === 'observer',
      metadata: JSON.stringify({ role, breakout: target.number, parent: session.roomName }),
      publishSources: [...sources],
    });
    return { serverUrl: this.video.serverUrl, token, roomName: target.roomName, room: target.number, endsAt: b.endsAt?.toISOString() ?? null };
  }

  async broadcastToBreakouts(sessionId: string, message: string, user: Actor) {
    await this.host(sessionId, user);
    if (!this.breakouts.get(sessionId)) throw new BusinessRuleError('Breakout rooms are closed', 'BREAKOUT_CLOSED');
    this.realtime.toSession(sessionId, SOCKET_EVENTS.BREAKOUT_UPDATE, { sessionId, type: 'broadcast', message } satisfies BreakoutEvent);
    return { ok: true };
  }

  async closeBreakouts(sessionId: string, user: Actor) {
    const s = await this.host(sessionId, user);
    await this.closeBreakoutsInternal(s);
    return { ok: true };
  }

  private async closeBreakoutsInternal(s: SessionCore) {
    const b = this.breakouts.close(s.id);
    if (!b) return;
    this.realtime.toSession(s.id, SOCKET_EVENTS.BREAKOUT_UPDATE, { sessionId: s.id, type: 'closed' } satisfies BreakoutEvent);
    this.broadcastState(s.id);
    // Give clients a moment to move back, then close the rooms.
    setTimeout(() => {
      for (const r of b.rooms) void this.video.closeRoom(r.roomName).catch(() => undefined);
    }, 15_000).unref?.();
  }

  // ───────── end of class ─────────

  /** Session ended: close breakouts and polls, save the whiteboard to the class files. */
  async onEnded(s: SessionCore) {
    await this.closeBreakoutsInternal(s).catch(() => undefined);
    await this.polls.closeAll(s.id, this.clock.now());
    if (!this.board.has(s.id)) return;
    const state = this.board.get(s.id);
    this.board.drop(s.id);
    if (!state.pages.some((p) => p.strokes.length) || !this.storage || !this.saveMaterial) return;
    const svg = whiteboardSvg(state);
    const stored = await this.storage.save({ folder: 'materials', extension: 'svg', contentType: 'image/svg+xml', bytes: new TextEncoder().encode(svg) });
    await this.saveMaterial(s.batchId, s.id, `Whiteboard · ${s.title}`, stored.url, s.batch.teacherId);
  }
}
