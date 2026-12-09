/**
 * In-memory, per-process classroom state: the raised-hand queue and who the host gave the floor.
 * Lost on restart by design (a class is short-lived); swap for Redis when running several API nodes.
 */
export interface QueuedHand {
  userId: string;
  name: string;
  raisedAt: Date;
}

export interface ClassLocks {
  mics: boolean;
  cams: boolean;
}

export interface WaitingPerson {
  userId: string;
  name: string;
  since: Date;
}

export class ClassroomState {
  private readonly hands = new Map<string, QueuedHand[]>();
  private readonly speakers = new Map<string, Set<string>>();
  private readonly locks = new Map<string, ClassLocks>();
  private readonly waitingOn = new Set<string>();
  private readonly waiting = new Map<string, Map<string, WaitingPerson>>();
  private readonly admitted = new Map<string, Set<string>>();

  // ── locks: students can't publish the locked source until the host unlocks it ──
  locksOf(sessionId: string): ClassLocks {
    return this.locks.get(sessionId) ?? { mics: false, cams: false };
  }

  setLocks(sessionId: string, patch: Partial<ClassLocks>): ClassLocks {
    const next = { ...this.locksOf(sessionId), ...patch };
    this.locks.set(sessionId, next);
    return next;
  }

  speakersOf(sessionId: string): string[] {
    return [...(this.speakers.get(sessionId) ?? [])];
  }

  // ── waiting room: students wait until the host admits them ──
  isWaitingRoom(sessionId: string) {
    return this.waitingOn.has(sessionId);
  }

  setWaitingRoom(sessionId: string, enabled: boolean) {
    if (enabled) this.waitingOn.add(sessionId);
    else this.waitingOn.delete(sessionId);
  }

  isAdmitted(sessionId: string, userId: string) {
    return this.admitted.get(sessionId)?.has(userId) ?? false;
  }

  /** Adds (or keeps) someone in the waiting list. */
  wait(sessionId: string, person: { id: string; name: string }, at: Date): WaitingPerson[] {
    const list = this.waiting.get(sessionId) ?? new Map<string, WaitingPerson>();
    if (!list.has(person.id)) list.set(person.id, { userId: person.id, name: person.name, since: at });
    this.waiting.set(sessionId, list);
    return this.waitingList(sessionId);
  }

  admit(sessionId: string, userId: string) {
    const set = this.admitted.get(sessionId) ?? new Set<string>();
    set.add(userId);
    this.admitted.set(sessionId, set);
    this.waiting.get(sessionId)?.delete(userId);
  }

  removeWaiting(sessionId: string, userId: string) {
    this.waiting.get(sessionId)?.delete(userId);
  }

  waitingList(sessionId: string): WaitingPerson[] {
    return [...(this.waiting.get(sessionId)?.values() ?? [])].sort((a, b) => a.since.getTime() - b.since.getTime());
  }

  raise(sessionId: string, user: { id: string; name: string }, at: Date): QueuedHand[] {
    const queue = this.hands.get(sessionId) ?? [];
    if (!queue.some((h) => h.userId === user.id)) queue.push({ userId: user.id, name: user.name, raisedAt: at });
    this.hands.set(sessionId, queue);
    return this.queue(sessionId);
  }

  lower(sessionId: string, userId: string): QueuedHand[] {
    const queue = (this.hands.get(sessionId) ?? []).filter((h) => h.userId !== userId);
    this.hands.set(sessionId, queue);
    return this.queue(sessionId);
  }

  queue(sessionId: string): QueuedHand[] {
    return [...(this.hands.get(sessionId) ?? [])].sort((a, b) => a.raisedAt.getTime() - b.raisedAt.getTime());
  }

  allowSpeak(sessionId: string, userId: string) {
    const set = this.speakers.get(sessionId) ?? new Set<string>();
    set.add(userId);
    this.speakers.set(sessionId, set);
  }

  revokeSpeak(sessionId: string, userId: string) {
    this.speakers.get(sessionId)?.delete(userId);
  }

  canSpeak(sessionId: string, userId: string) {
    return this.speakers.get(sessionId)?.has(userId) ?? false;
  }

  clear(sessionId: string) {
    this.hands.delete(sessionId);
    this.speakers.delete(sessionId);
    this.locks.delete(sessionId);
    this.waitingOn.delete(sessionId);
    this.waiting.delete(sessionId);
    this.admitted.delete(sessionId);
  }
}
