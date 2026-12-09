export interface BreakoutRoom {
  number: number;
  roomName: string;
  members: { userId: string; name: string }[];
}

export interface Breakouts {
  rooms: BreakoutRoom[];
  endsAt: Date | null;
  timer: ReturnType<typeof setTimeout> | null;
}

/** Spreads students over `count` rooms: explicit choices first, then the rest round-robin into the emptiest rooms. */
export function assignRooms(students: { userId: string; name: string }[], count: number, chosen: Record<string, number>, baseRoom: string): BreakoutRoom[] {
  const rooms: BreakoutRoom[] = Array.from({ length: count }, (_, i) => ({ number: i + 1, roomName: `${baseRoom}-br-${i + 1}`, members: [] }));
  const rest: { userId: string; name: string }[] = [];
  for (const s of students) {
    const n = chosen[s.userId];
    if (n && n >= 1 && n <= count) rooms[n - 1]!.members.push(s);
    else rest.push(s);
  }
  for (const s of rest) rooms.reduce((a, b) => (b.members.length < a.members.length ? b : a)).members.push(s);
  return rooms;
}

/** In-memory breakout rooms per session. */
export class BreakoutStore {
  private readonly bySession = new Map<string, Breakouts>();

  get(sessionId: string): Breakouts | null {
    return this.bySession.get(sessionId) ?? null;
  }

  open(sessionId: string, b: Breakouts) {
    this.close(sessionId);
    this.bySession.set(sessionId, b);
  }

  roomOf(sessionId: string, userId: string): BreakoutRoom | null {
    return this.get(sessionId)?.rooms.find((r) => r.members.some((m) => m.userId === userId)) ?? null;
  }

  close(sessionId: string): Breakouts | null {
    const b = this.bySession.get(sessionId) ?? null;
    if (b?.timer) clearTimeout(b.timer);
    this.bySession.delete(sessionId);
    return b;
  }
}
