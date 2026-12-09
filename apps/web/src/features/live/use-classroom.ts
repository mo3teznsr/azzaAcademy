'use client';

import { useCallback, useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  SOCKET_EVENTS,
  type BreakoutEvent,
  type ClassPollView,
  type ClassroomStateEvent,
  type WaitingEntry,
  type WbEvent,
  type WbStroke,
  type WhiteboardState,
} from '@azza/shared';
import { classroomApi, type ClassroomSnapshot } from '@/lib/api';
import { getSocket, useSocketEvent } from '@/lib/realtime/socket';

export interface FloatingReaction {
  id: string;
  emoji: string;
  name: string;
}

const key = (sessionId: string) => ['classroom', sessionId] as const;

/**
 * The live-class tools' state: host switches, whiteboard, polls, breakouts, waiting list and reactions. Starts from the
 * REST snapshot and then follows the socket events (the room's socket join happens in useRoomRealtime).
 */
export function useClassroom(sessionId: string, meId: string | undefined) {
  const qc = useQueryClient();
  const snap = useQuery({ queryKey: key(sessionId), queryFn: () => classroomApi.snapshot(sessionId), staleTime: Infinity });
  const [reactions, setReactions] = useState<FloatingReaction[]>([]);
  const [broadcast, setBroadcast] = useState<string | null>(null);

  const patch = useCallback((fn: (s: ClassroomSnapshot) => ClassroomSnapshot) => qc.setQueryData<ClassroomSnapshot>(key(sessionId), (s) => (s ? fn(s) : s)), [qc, sessionId]);

  // Reconnects can miss events: refetch the snapshot whenever the socket comes back.
  useEffect(() => {
    const s = getSocket();
    const refresh = () => void qc.invalidateQueries({ queryKey: key(sessionId) });
    s.on('connect', refresh);
    return () => {
      s.off('connect', refresh);
    };
  }, [qc, sessionId]);

  useSocketEvent<ClassroomStateEvent>(SOCKET_EVENTS.CLASSROOM_STATE, (e) => {
    if (e.sessionId === sessionId) patch((s) => ({ ...s, state: e, whiteboard: { ...s.whiteboard, studentsCanDraw: e.studentsCanDraw } }));
  });
  useSocketEvent<{ sessionId: string; waiting: WaitingEntry[] }>(SOCKET_EVENTS.WAITING_LIST, (e) => {
    if (e.sessionId === sessionId) patch((s) => ({ ...s, waiting: e.waiting }));
  });
  useSocketEvent<WbEvent>(SOCKET_EVENTS.WB_EVENT, (e) => {
    if (e.sessionId !== sessionId) return;
    patch((s) => ({ ...s, whiteboard: applyBoard(s.whiteboard, e) }));
  });
  useSocketEvent<{ sessionId: string; poll: ClassPollView }>(SOCKET_EVENTS.POLL_UPDATE, (e) => {
    if (e.sessionId !== sessionId) return;
    patch((s) => {
      const existing = s.polls.find((p) => p.id === e.poll.id);
      // Session-wide updates carry no personal data: keep my vote and any voter names already known.
      const poll: ClassPollView = existing ? { ...existing, ...e.poll, myVote: e.poll.myVote ?? existing.myVote, voters: e.poll.voters ?? existing.voters } : e.poll;
      return { ...s, polls: existing ? s.polls.map((p) => (p.id === poll.id ? poll : p)) : [...s.polls, poll] };
    });
  });
  useSocketEvent<BreakoutEvent>(SOCKET_EVENTS.BREAKOUT_UPDATE, (e) => {
    if (e.sessionId !== sessionId) return;
    if (e.type === 'broadcast') {
      setBroadcast(e.message ?? null);
      return;
    }
    if (e.type === 'closed') patch((s) => ({ ...s, breakout: { open: false } }));
    else patch((s) => ({ ...s, breakout: { open: true, endsAt: e.endsAt ?? null, room: e.room ?? null, rooms: e.rooms ?? (s.breakout.open ? s.breakout.rooms : undefined) } }));
  });
  useSocketEvent<{ sessionId: string; emoji: string; name: string; at: string; userId: string }>(SOCKET_EVENTS.REACTION, (e) => {
    if (e.sessionId !== sessionId) return;
    const id = `${e.userId}-${e.at}`;
    setReactions((r) => [...r.slice(-20), { id, emoji: e.emoji, name: e.name }]);
    setTimeout(() => setReactions((r) => r.filter((x) => x.id !== id)), 3500);
  });

  const react = useCallback((emoji: string) => getSocket().emit(SOCKET_EVENTS.SEND_REACTION, { sessionId, emoji }), [sessionId]);

  /** Draws locally at once (optimistic), then sends; the server's echo replaces it by id. */
  const draw = useCallback(
    (stroke: Omit<WbStroke, 'userId'>) => {
      if (meId) patch((s) => ({ ...s, whiteboard: applyBoard(s.whiteboard, { sessionId, type: 'draw', page: s.whiteboard.current, stroke: { ...stroke, userId: meId } }) }));
      getSocket().emit(SOCKET_EVENTS.WB_DRAW, { sessionId, stroke });
    },
    [meId, patch, sessionId],
  );
  const undo = useCallback(() => getSocket().emit(SOCKET_EVENTS.WB_UNDO, { sessionId }), [sessionId]);

  return { snapshot: snap.data, isLoading: snap.isPending, reactions, broadcast, dismissBroadcast: () => setBroadcast(null), react, draw, undo, refresh: () => snap.refetch() };
}

export function applyBoard(b: WhiteboardState, e: WbEvent): WhiteboardState {
  switch (e.type) {
    case 'state':
      return e.state;
    case 'clear':
      return { ...b, pages: b.pages.map((p, i) => (i === e.page ? { ...p, strokes: [] } : p)) };
    case 'undo':
      return { ...b, pages: b.pages.map((p, i) => (i === e.page ? { ...p, strokes: p.strokes.filter((s) => s.id !== e.strokeId) } : p)) };
    case 'draw':
      return {
        ...b,
        pages: b.pages.map((p, i) => {
          if (i !== e.page) return p;
          const at = p.strokes.findIndex((s) => s.id === e.stroke.id);
          return { ...p, strokes: at >= 0 ? p.strokes.map((s, j) => (j === at ? e.stroke : s)) : [...p.strokes, e.stroke] };
        }),
      };
  }
}
