import type { BreakoutCreateInput, BreakoutRoomView, ClassPollInput, ClassPollView, ClassroomStateEvent, SessionRecapView, WaitingEntry, WhiteboardControlInput, WhiteboardState } from '@azza/shared';
import { http } from './client';

export interface ClassroomSnapshot {
  state: ClassroomStateEvent;
  whiteboard: WhiteboardState;
  polls: ClassPollView[];
  breakout: { open: false } | { open: true; endsAt: string | null; room: number | null; rooms?: BreakoutRoomView[] };
  waiting?: WaitingEntry[];
  role: 'host' | 'student' | 'observer';
}

export interface BreakoutTicket {
  serverUrl: string;
  token: string;
  roomName: string;
  room: number;
  endsAt: string | null;
}

const base = (id: string) => `/api/v1/sessions/${id}/classroom`;

/** Live-class tools: host controls, whiteboard pages, polls, breakout rooms. */
export const classroomApi = {
  snapshot: (id: string) => http.get<ClassroomSnapshot>(base(id)),
  muteAll: (id: string) => http.post<{ muted: number }>(`${base(id)}/mute-all`),
  setLocks: (id: string, locks: { mics?: boolean; cams?: boolean }) => http.put<ClassroomStateEvent>(`${base(id)}/locks`, locks),
  setWaitingRoom: (id: string, enabled: boolean) => http.put<ClassroomStateEvent>(`${base(id)}/waiting-room`, { enabled }),
  admit: (id: string, userId: string | 'all') => http.post<{ waiting: WaitingEntry[] }>(`${base(id)}/waiting/${userId}/admit`),
  deny: (id: string, userId: string) => http.post<{ waiting: WaitingEntry[] }>(`${base(id)}/waiting/${userId}/deny`),
  board: (id: string, input: WhiteboardControlInput) => http.post<WhiteboardState>(`${base(id)}/whiteboard`, input),
  createPoll: (id: string, input: ClassPollInput) => http.post<ClassPollView>(`${base(id)}/polls`, input),
  vote: (id: string, pollId: string, optionIndex: number) => http.post<{ ok: true }>(`${base(id)}/polls/${pollId}/vote`, { optionIndex }),
  closePoll: (id: string, pollId: string) => http.post<{ ok: true }>(`${base(id)}/polls/${pollId}/close`),
  openBreakouts: (id: string, input: BreakoutCreateInput) => http.post<{ rooms: BreakoutRoomView[]; endsAt: string | null }>(`${base(id)}/breakouts`, input),
  joinBreakout: (id: string, room?: number) => http.post<BreakoutTicket>(`${base(id)}/breakouts/join${room ? `?room=${room}` : ''}`),
  broadcast: (id: string, message: string) => http.post<{ ok: true }>(`${base(id)}/breakouts/broadcast`, { message }),
  closeBreakouts: (id: string) => http.post<{ ok: true }>(`${base(id)}/breakouts/close`),
  recap: (id: string) => http.get<SessionRecapView | null>(`/api/v1/sessions/${id}/recap`),
};
