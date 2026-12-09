import { describe, expect, test } from 'bun:test';
import { SOCKET_EVENTS, type WbStroke } from '@azza/shared';
import type { PublishSource, RealtimeBroadcaster, RoomParticipant, VideoGrant, VideoProvider } from '../src/core/ports';
import { FixedClock } from '../src/infrastructure/clock';
import { FakeLlmClient } from '../src/infrastructure/ai/llm-clients';
import { assignRooms, BreakoutStore } from '../src/modules/classroom/breakouts';
import { ClassroomService } from '../src/modules/classroom/classroom.service';
import type { PollRepository, PollRow, VoteRow } from '../src/modules/classroom/poll.repository';
import { parseRecapJson, RecapService, type RecapRepository, type RecapRow } from '../src/modules/classroom/recap.service';
import { WhiteboardStore, whiteboardSvg } from '../src/modules/classroom/whiteboard';
import { ClassroomState } from '../src/modules/sessions/classroom-state';
import { JoinPolicy } from '../src/modules/sessions/join-policy';
import type { SessionCore, SessionRepository } from '../src/modules/sessions/session.repository';
import { SessionService, type EarningsAccrual, type RescheduleRequestLog } from '../src/modules/sessions/session.service';
import type { Notifier } from '../src/modules/notifications/notification.types';

const NOW = new Date('2026-12-10T15:05:00Z');

const session = {
  id: 's1',
  batchId: 'b1',
  number: 3,
  title: 'Pivot tables',
  status: 'LIVE',
  startsAt: new Date('2026-12-10T15:00:00Z'),
  endsAt: new Date('2026-12-10T16:30:00Z'),
  hostId: 'lina',
  roomName: 'room-s1',
  egressId: 'eg-video',
  audioEgressId: 'eg-audio',
  movedFrom: null,
  startedAt: new Date('2026-12-10T15:00:00Z'),
  endedAt: null,
  recordingUrl: null,
  batch: { id: 'b1', code: 'B1', teacherId: 'lina', capacity: 20, timezone: 'Asia/Dubai', status: 'RUNNING', course: { id: 'c1', titleEn: 'Excel', titleAr: 'إكسل' } },
} as unknown as SessionCore;

const lina = { id: 'lina', name: 'Lina', role: 'TEACHER' as const };
const sara = { id: 'sara', name: 'Sara', role: 'STUDENT' as const };
const omar = { id: 'omar', name: 'Omar', role: 'STUDENT' as const };
const nour = { id: 'nour', name: 'Nour', role: 'ADMIN' as const };

type Sent = { to: string; event: string; payload: unknown };

class FakeVideo {
  tokens: VideoGrant[] = [];
  sources: Record<string, PublishSource[]> = {};
  muted: string[] = [];
  participants: RoomParticipant[] = [
    { identity: 'lina', name: 'Lina', role: 'host' },
    { identity: 'sara', name: 'Sara', role: 'student' },
    { identity: 'omar', name: 'Omar', role: 'student' },
    { identity: 'huda', name: 'Huda', role: 'student' },
  ];
  ensured: string[] = [];
  closed: string[] = [];
  serverUrl = 'wss://lk';
  async createJoinToken(g: VideoGrant) {
    this.tokens.push(g);
    return `tok-${g.roomName}-${g.identity}`;
  }
  async ensureRoom(name: string) {
    this.ensured.push(name);
  }
  async setPublishSources(_room: string, id: string, sources: PublishSource[]) {
    this.sources[id] = sources;
  }
  async muteParticipant(_room: string, id: string) {
    this.muted.push(id);
  }
  async listParticipants() {
    return this.participants;
  }
  async closeRoom(name: string) {
    this.closed.push(name);
  }
}

function build(status: SessionCore['status'] = 'LIVE') {
  const sent: Sent[] = [];
  const realtime: RealtimeBroadcaster = {
    toUser: (to, event, payload) => void sent.push({ to: `user:${to}`, event, payload }),
    toSession: (to, event, payload) => void sent.push({ to: `session:${to}`, event, payload }),
    toRole: () => undefined,
  };
  const video = new FakeVideo();
  const state = new ClassroomState();
  const enrollment: Record<string, string> = { sara: 'ACTIVE', omar: 'ACTIVE', huda: 'ACTIVE' };
  const repo = {
    findCore: async () => ({ ...session, status }),
    enrollmentStatus: async (userId: string) => enrollment[userId] ?? null,
  } as unknown as SessionRepository;
  const clock = new FixedClock(NOW);
  const sessions = new SessionService(repo, new JoinPolicy(), state, video as unknown as VideoProvider, realtime, {} as Notifier, {} as EarningsAccrual, clock, {} as RescheduleRequestLog);
  const polls = new MemPolls();
  const saved: unknown[] = [];
  const storage = { save: async (f: { folder: string; extension: string; bytes: Uint8Array }) => ({ key: `${f.folder}/wb.${f.extension}`, url: `https://cdn.test/${f.folder}/wb.${f.extension}` }) };
  const classroom = new ClassroomService(sessions, state, new WhiteboardStore(), new BreakoutStore(), polls, video as unknown as VideoProvider, realtime, clock, storage, async (...args) => void saved.push(args));
  return { sessions, classroom, video, state, sent, polls, saved, clock };
}

class MemPolls implements PollRepository {
  rows: PollRow[] = [];
  votesRows: VoteRow[] = [];
  async create(p: Pick<PollRow, 'sessionId' | 'question' | 'options' | 'anonymous' | 'createdById'>) {
    const r: PollRow = { ...p, id: `p${this.rows.length + 1}`, status: 'OPEN', createdAt: NOW, closedAt: null };
    this.rows.push(r);
    return r;
  }
  async get(id: string) {
    return this.rows.find((r) => r.id === id) ?? null;
  }
  async list(sessionId: string) {
    return this.rows.filter((r) => r.sessionId === sessionId);
  }
  async close(id: string) {
    const r = this.rows.find((x) => x.id === id);
    if (r) r.status = 'CLOSED';
  }
  async closeAll(sessionId: string) {
    for (const r of this.rows) if (r.sessionId === sessionId) r.status = 'CLOSED';
  }
  async vote(pollId: string, userId: string, optionIndex: number) {
    this.votesRows = this.votesRows.filter((v) => !(v.pollId === pollId && v.userId === userId));
    this.votesRows.push({ pollId, userId, optionIndex, name: userId });
  }
  async votes(ids: string[]) {
    return this.votesRows.filter((v) => ids.includes(v.pollId));
  }
}

const stroke = (id: string, extra: Partial<WbStroke> = {}) => ({ id, tool: 'pen' as const, color: '#112233', width: 0.004, points: [0.1, 0.1, 0.2, 0.25], ...extra });

describe('waiting room and locks in join', () => {
  test('students wait until admitted; hosts are told who is waiting; admitting lets them in', async () => {
    const { sessions, classroom, sent } = build();
    await classroom.setWaitingRoom('s1', true, lina);
    const r = await sessions.join('s1', sara);
    expect(r).toMatchObject({ waiting: true });
    expect(sent.filter((e) => e.event === SOCKET_EVENTS.WAITING_LIST && e.to === 'user:lina').at(-1)!.payload).toMatchObject({ waiting: [{ userId: 'sara', name: 'Sara' }] });
    // The host never waits.
    expect(await sessions.join('s1', lina)).toHaveProperty('token');
    await classroom.admit('s1', 'sara', lina);
    expect(sent.some((e) => e.to === 'user:sara' && e.event === SOCKET_EVENTS.WAITING_ADMITTED)).toBe(true);
    expect(await sessions.join('s1', sara)).toHaveProperty('token');
  });

  test('turning the waiting room off admits everyone waiting; deny tells the student', async () => {
    const { sessions, classroom, sent } = build();
    await classroom.setWaitingRoom('s1', true, lina);
    await sessions.join('s1', sara);
    await sessions.join('s1', omar);
    await classroom.deny('s1', 'omar', lina);
    expect(sent.some((e) => e.to === 'user:omar' && e.event === SOCKET_EVENTS.WAITING_DENIED)).toBe(true);
    await classroom.setWaitingRoom('s1', false, lina);
    expect(sent.some((e) => e.to === 'user:sara' && e.event === SOCKET_EVENTS.WAITING_ADMITTED)).toBe(true);
    expect(await sessions.join('s1', sara)).toHaveProperty('token');
  });

  test('students start listen-only; given the floor they get mic and camera minus whatever is locked', async () => {
    const { sessions, classroom, video } = build();
    await sessions.join('s1', sara);
    expect(video.tokens.at(-1)).toMatchObject({ canPublish: false, publishSources: [] });
    await sessions.moderate('s1', 'sara', 'allow-speak', lina);
    expect(video.sources.sara).toEqual(['microphone', 'camera']);
    await classroom.setLocks('s1', { cams: true }, lina);
    expect(video.sources.sara).toEqual(['microphone']);
    await sessions.join('s1', sara);
    expect(video.tokens.at(-1)).toMatchObject({ canPublish: true, publishSources: ['microphone'] });
    await classroom.setLocks('s1', { mics: true }, lina);
    expect(video.sources.sara).toEqual([]);
    await expect(sessions.moderate('s1', 'omar', 'allow-speak', lina)).rejects.toMatchObject({ code: 'CLASS_LOCKED' });
  });

  test('locking mics mutes every student; mute all skips the host; only hosts can do it', async () => {
    const { classroom, video, sent } = build();
    await classroom.setLocks('s1', { mics: true }, lina);
    expect(video.muted.sort()).toEqual(['huda', 'omar', 'sara']);
    expect(sent.find((e) => e.event === SOCKET_EVENTS.CLASSROOM_STATE)!.payload).toMatchObject({ micsLocked: true, camsLocked: false });
    await expect(classroom.muteAll('s1', sara)).rejects.toMatchObject({ status: 403 });
    expect((await classroom.muteAll('s1', nour)).muted).toBe(3);
  });
});

describe('reactions', () => {
  test('known emoji only, rate-limited per person', async () => {
    const { classroom, sent, clock } = build();
    expect(await classroom.react('s1', '👏', sara)).toEqual({ sent: true });
    expect(await classroom.react('s1', '👏', sara)).toEqual({ sent: false });
    clock.set(new Date(NOW.getTime() + 1000));
    expect(await classroom.react('s1', '🎉', sara)).toEqual({ sent: true });
    await expect(classroom.react('s1', '💩', sara)).rejects.toMatchObject({ code: 'VALIDATION' });
    expect(sent.filter((e) => e.event === SOCKET_EVENTS.REACTION)).toHaveLength(2);
  });
});

describe('whiteboard', () => {
  test('host draws; students only when allowed; undo removes your own latest stroke', async () => {
    const { classroom, sent } = build();
    await classroom.draw('s1', stroke('a'), lina);
    await expect(classroom.draw('s1', stroke('b'), sara)).rejects.toMatchObject({ status: 403 });
    await classroom.controlBoard('s1', { action: 'drawing', studentsCanDraw: true }, lina);
    await classroom.draw('s1', stroke('b'), sara);
    await classroom.draw('s1', stroke('c'), sara);
    expect(await classroom.undo('s1', sara)).toEqual({ page: 0, strokeId: 'c' });
    const snap = await classroom.snapshot('s1', sara);
    expect(snap.whiteboard.pages[0]!.strokes.map((s) => s.id)).toEqual(['a', 'b']);
    expect(sent.filter((e) => e.event === SOCKET_EVENTS.WB_EVENT).map((e) => (e.payload as { type: string }).type)).toEqual(['draw', 'state', 'draw', 'draw', 'undo']);
  });

  test('students cannot overwrite someone else’s stroke; bad strokes are refused; pages and clear', async () => {
    const { classroom } = build();
    await classroom.controlBoard('s1', { action: 'drawing', studentsCanDraw: true }, lina);
    await classroom.draw('s1', stroke('a'), lina);
    await expect(classroom.draw('s1', stroke('a', { color: '#ff0000' }), sara)).rejects.toMatchObject({ code: 'WHITEBOARD_FULL' });
    await expect(classroom.draw('s1', { ...stroke('x'), points: [2, 2] }, lina)).rejects.toMatchObject({ code: 'VALIDATION' });
    const st = await classroom.controlBoard('s1', { action: 'addPage', background: null }, lina);
    expect(st).toMatchObject({ current: 1 });
    expect(st.pages).toHaveLength(2);
    await classroom.controlBoard('s1', { action: 'clear', page: 0 }, lina);
    expect((await classroom.snapshot('s1', lina)).whiteboard.pages[0]!.strokes).toEqual([]);
    await expect(classroom.controlBoard('s1', { action: 'clear', page: 0 }, sara)).rejects.toMatchObject({ status: 403 });
  });

  test('the board is saved to the class files when the session ends (and only if something was drawn)', async () => {
    const { classroom, saved } = build();
    await classroom.onEnded(session);
    expect(saved).toHaveLength(0);
    await classroom.draw('s1', stroke('a'), lina);
    await classroom.draw('s1', stroke('t', { tool: 'text', text: '<b>x</b>' }), lina);
    await classroom.onEnded(session);
    expect(saved[0]).toEqual(['b1', 's1', 'Whiteboard · Pivot tables', 'https://cdn.test/materials/wb.svg', 'lina']);
  });

  test('SVG export: shapes, escaped text, highlighter opacity', () => {
    const svg = whiteboardSvg({
      current: 0,
      studentsCanDraw: false,
      pages: [{ id: 'p', background: null, strokes: [{ ...stroke('r', { tool: 'rect' }), userId: 'u' }, { ...stroke('h', { tool: 'highlighter' }), userId: 'u' }, { ...stroke('t', { tool: 'text', text: '<script>' }), userId: 'u' }] }],
    });
    expect(svg).toContain('<rect x="160.0" y="90.0" width="160.0" height="135.0"');
    expect(svg).toContain('stroke-opacity="0.35"');
    expect(svg).toContain('&lt;script&gt;');
    expect(svg).not.toContain('<script>');
  });
});

describe('polls', () => {
  test('host opens a poll, students vote (and can change), counts go to everyone, names only to hosts', async () => {
    const { classroom, sent } = build();
    const p = await classroom.createPoll('s1', { question: 'Ready?', options: ['Yes', 'No'], anonymous: false }, lina);
    await classroom.vote('s1', p.id, 0, sara);
    await classroom.vote('s1', p.id, 1, omar);
    await classroom.vote('s1', p.id, 0, omar);
    const toClass = sent.filter((e) => e.event === SOCKET_EVENTS.POLL_UPDATE && e.to === 'session:s1').at(-1)!.payload as { poll: { counts: number[]; voters?: unknown } };
    expect(toClass.poll.counts).toEqual([2, 0]);
    expect(toClass.poll.voters).toBeUndefined();
    const toHost = sent.filter((e) => e.event === SOCKET_EVENTS.POLL_UPDATE && e.to === 'user:lina').at(-1)!.payload as { poll: { voters: string[][] } };
    expect(toHost.poll.voters).toEqual([['sara', 'omar'], []]);
    expect((await classroom.snapshot('s1', sara)).polls[0]).toMatchObject({ myVote: 0, total: 2 });
    await classroom.closePoll('s1', p.id, lina);
    await expect(classroom.vote('s1', p.id, 1, sara)).rejects.toMatchObject({ code: 'POLL_CLOSED' });
    await expect(classroom.vote('s1', p.id, 5, sara)).rejects.toMatchObject({ code: 'POLL_CLOSED' });
  });

  test('students cannot open polls; polls need a live class', async () => {
    const { classroom } = build();
    await expect(classroom.createPoll('s1', { question: 'x', options: ['a', 'b'] }, sara)).rejects.toMatchObject({ status: 403 });
    const ended = build('ENDED');
    await expect(ended.classroom.createPoll('s1', { question: 'x', options: ['a', 'b'] }, lina)).rejects.toMatchObject({ code: 'SESSION_NOT_LIVE' });
  });
});

describe('breakout rooms', () => {
  test('assignRooms honours choices then fills the emptiest rooms', () => {
    const students = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ userId: id, name: id }));
    const rooms = assignRooms(students, 2, { e: 2, d: 2 }, 'r');
    expect(rooms.map((r) => r.members.map((m) => m.userId))).toEqual([['a', 'b', 'c'], ['d', 'e']]);
    expect(rooms[1]!.roomName).toBe('r-br-2');
  });

  test('open → each student is told their room and gets a ticket for it only; host can visit any; close calls everyone back', async () => {
    const { classroom, video, sent } = build();
    const r = await classroom.openBreakouts('s1', { rooms: 2, minutes: null, assignments: { sara: 1, omar: 2 } }, lina);
    expect(r.rooms.map((x) => x.members.length)).toEqual([2, 1]);
    const saraEvent = sent.find((e) => e.to === 'user:sara' && e.event === SOCKET_EVENTS.BREAKOUT_UPDATE)!.payload as { room: number };
    expect(saraEvent.room).toBe(1);
    const ticket = await classroom.joinBreakout('s1', 2, sara);
    expect(ticket).toMatchObject({ roomName: 'room-s1-br-1', room: 1 });
    expect(video.tokens.at(-1)).toMatchObject({ publishSources: ['microphone', 'camera'], isHost: false });
    expect(await classroom.joinBreakout('s1', 2, lina)).toMatchObject({ roomName: 'room-s1-br-2' });
    await classroom.broadcastToBreakouts('s1', 'Two minutes left', lina);
    await classroom.closeBreakouts('s1', lina);
    expect(sent.filter((e) => e.event === SOCKET_EVENTS.BREAKOUT_UPDATE && e.to === 'session:s1').map((e) => (e.payload as { type: string }).type)).toEqual(['broadcast', 'closed']);
    await expect(classroom.joinBreakout('s1', 1, sara)).rejects.toMatchObject({ code: 'BREAKOUT_CLOSED' });
  });

  test('needs at least two students; locks apply inside breakouts', async () => {
    const { classroom, video } = build();
    video.participants = video.participants.slice(0, 2);
    await expect(classroom.openBreakouts('s1', { rooms: 2 }, lina)).rejects.toMatchObject({ code: 'BREAKOUT_TOO_FEW' });
    const ctx = build();
    await ctx.classroom.setLocks('s1', { cams: true }, lina);
    await ctx.classroom.openBreakouts('s1', { rooms: 2 }, lina);
    await ctx.classroom.joinBreakout('s1', null, sara);
    expect(ctx.video.tokens.at(-1)!.publishSources).toEqual(['microphone']);
  });
});

describe('AI recap', () => {
  const transcript = 'Today we learned pivot tables. '.repeat(20);
  class MemRecaps implements RecapRepository {
    row: RecapRow | null = null;
    async upsertAudio(sessionId: string, audioUrl: string) {
      this.row = { sessionId, status: 'PENDING', audioUrl, transcript: null, summary: null, keyPoints: [], announcementId: null, quizId: null, error: null, attempts: 0 };
    }
    async get() {
      return this.row;
    }
    async claim() {
      if (this.row?.status !== 'PENDING') return [];
      this.row.status = 'PROCESSING';
      this.row.attempts++;
      return [{ ...this.row }];
    }
    async save(_id: string, data: Partial<RecapRow>) {
      Object.assign(this.row!, data);
    }
    async session() {
      return { ...session, teacherName: 'Lina' };
    }
  }

  function recapHarness(reply: string, configured = true) {
    const repo = new MemRecaps();
    const posted: unknown[] = [];
    const quizzes: unknown[] = [];
    const notified: unknown[] = [];
    const gateway = {
      isConfigured: async () => configured,
      transcribe: async () => ({ text: transcript, provider: 'OPENAI' as const, model: 'whisper', usedFallback: false, usage: { inputTokens: 0, outputTokens: 0 }, costFils: 0, durationMs: 1 }),
      chat: async () => ({ text: reply, toolCalls: [], provider: 'OPENAI' as const, model: 'm', usedFallback: false, usage: { inputTokens: 0, outputTokens: 0 }, costFils: 0, durationMs: 1 }),
    };
    const service = new RecapService(
      repo,
      gateway,
      {
        postAnnouncement: async (batchId, input, teacherId) => (posted.push({ batchId, input, teacherId }), { id: 'ann1' }),
        createQuiz: async (batchId, input, teacherId) => (quizzes.push({ batchId, input, teacherId }), { id: 'quiz1' }),
        fetchAudio: async () => ({ bytes: new Uint8Array(10), contentType: 'audio/ogg' }),
      },
      { notify: async (...a: unknown[]) => void notified.push(a) } as unknown as Notifier,
      new FixedClock(NOW),
      () => {},
    );
    return { repo, service, posted, quizzes, notified };
  }

  const good = JSON.stringify({
    summary: 'We built pivot tables from a sales list and grouped by region and month.',
    keyPoints: ['Insert › PivotTable', 'Drag fields to Rows and Values'],
    quiz: [{ prompt: 'Where do you insert a pivot table?', options: ['Insert tab', 'View tab', 'Data tab'], correct: 0 }],
  });

  test('audio → transcript → announcement as the teacher + draft quiz + teacher notified', async () => {
    const h = recapHarness(`Here you go:\n\`\`\`json\n${good}\n\`\`\``);
    await h.service.onAudioRecording(session, 'https://lk/audio.ogg');
    expect(await h.service.processPending()).toEqual({ ready: 1, skipped: 0, failed: 0 });
    expect(h.posted[0]).toMatchObject({ batchId: 'b1', teacherId: 'lina', input: { title: 'Recap: Pivot tables', notify: true } });
    expect((h.posted[0] as { input: { body: string } }).input.body).toContain('- Insert › PivotTable');
    expect(h.quizzes[0]).toMatchObject({ batchId: 'b1', teacherId: 'lina', input: { title: 'Review: Pivot tables', questions: [{ type: 'SINGLE', options: [{ correct: true }, { correct: false }, { correct: false }] }] } });
    expect(h.repo.row).toMatchObject({ status: 'READY', announcementId: 'ann1', quizId: 'quiz1', transcript: transcript.trim() });
    expect(h.notified).toHaveLength(1);
  });

  test('skipped without models; a bad model reply is retried then fails', async () => {
    const off = recapHarness(good, false);
    await off.service.onAudioRecording(session, 'u');
    expect(await off.service.processPending()).toEqual({ ready: 0, skipped: 1, failed: 0 });
    expect(off.repo.row!.error).toContain('Admin › AI');

    const bad = recapHarness('not json');
    await bad.service.onAudioRecording(session, 'u');
    for (let i = 0; i < 3; i++) await bad.service.processPending();
    expect(bad.repo.row).toMatchObject({ status: 'FAILED', error: 'The model did not return a usable recap' });
    expect(bad.posted).toHaveLength(0);
  });

  test('parseRecapJson tolerates fences and rejects junk', () => {
    expect(parseRecapJson(`\`\`\`json\n${good}\n\`\`\``)!.keyPoints).toHaveLength(2);
    expect(parseRecapJson('{"summary": "short"}')).toBeNull();
    expect(parseRecapJson('nothing')).toBeNull();
  });

  test('the fake LLM client transcribes for local testing', async () => {
    const r = await new FakeLlmClient().transcribe({ file: { bytes: new TextEncoder().encode('hello'), fileName: 'a.ogg' } });
    expect(r.text).toBe('hello');
  });
});
