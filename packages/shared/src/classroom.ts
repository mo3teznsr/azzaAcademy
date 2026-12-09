import { z } from 'zod';

/** Emoji reactions students and hosts can send in a live class. */
export const CLASS_REACTIONS = ['👍', '👏', '❤️', '😂', '😮', '🎉', '🤔', '🙏'] as const;
export type ClassReaction = (typeof CLASS_REACTIONS)[number];

export const WB_TOOLS = ['pen', 'highlighter', 'eraser', 'line', 'rect', 'ellipse', 'text'] as const;
export type WbTool = (typeof WB_TOOLS)[number];

/** One whiteboard mark. Coordinates are 0–1 fractions of the board, so every screen size draws the same picture. */
export const wbStrokeInput = z.object({
  id: z.string().min(1).max(40),
  tool: z.enum(WB_TOOLS),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  /** Line width as a fraction of the board width. */
  width: z.number().min(0.0005).max(0.05),
  /** [x1, y1, x2, y2, …]; shapes use the first and last point. */
  points: z.array(z.number().min(0).max(1)).min(2).max(4000),
  text: z.string().max(500).optional(),
});
export type WbStroke = z.infer<typeof wbStrokeInput> & { userId: string };

export interface WbPage {
  id: string;
  /** A slide or PDF page image behind the drawing (our storage URL). */
  background: string | null;
  strokes: WbStroke[];
}

export interface WhiteboardState {
  pages: WbPage[];
  current: number;
  studentsCanDraw: boolean;
}

/** `wb:event` */
export type WbEvent =
  | { sessionId: string; type: 'draw'; page: number; stroke: WbStroke }
  | { sessionId: string; type: 'undo'; page: number; strokeId: string }
  | { sessionId: string; type: 'clear'; page: number }
  | { sessionId: string; type: 'state'; state: WhiteboardState };

/** `classroom:state`: the host's switches, sent to everyone in the class. */
export interface ClassroomStateEvent {
  sessionId: string;
  micsLocked: boolean;
  camsLocked: boolean;
  waitingRoom: boolean;
  studentsCanDraw: boolean;
  breakoutsOpen: boolean;
}

export interface WaitingEntry {
  userId: string;
  name: string;
  since: string;
}

export const classLocksInput = z.object({ mics: z.boolean().optional(), cams: z.boolean().optional() });
export const waitingRoomInput = z.object({ enabled: z.boolean() });
export const whiteboardControlInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('clear'), page: z.number().int().min(0) }),
  z.object({ action: z.literal('page'), page: z.number().int().min(0) }),
  z.object({ action: z.literal('addPage'), background: z.url().max(500).nullish() }),
  z.object({ action: z.literal('drawing'), studentsCanDraw: z.boolean() }),
]);
export type WhiteboardControlInput = z.infer<typeof whiteboardControlInput>;

export const classPollInput = z.object({
  question: z.string().trim().min(1).max(300),
  options: z.array(z.string().trim().min(1).max(120)).min(2).max(8),
  anonymous: z.boolean().default(true),
});
export type ClassPollInput = z.input<typeof classPollInput>;
export const classPollVoteInput = z.object({ optionIndex: z.number().int().min(0).max(7) });

export interface ClassPollView {
  id: string;
  question: string;
  options: string[];
  anonymous: boolean;
  status: 'OPEN' | 'CLOSED';
  counts: number[];
  total: number;
  /** The viewer's own vote, if any. */
  myVote: number | null;
  /** Names per option (hosts only, non-anonymous polls). */
  voters?: string[][];
  createdAt: string;
}

export const breakoutCreateInput = z.object({
  rooms: z.number().int().min(2).max(20),
  /** Minutes until everyone is called back (shown as a countdown); null = until the host closes them. */
  minutes: z.number().int().min(1).max(120).nullable().default(null),
  /** userId → room number (1-based); students not listed are spread evenly. */
  assignments: z.record(z.string(), z.number().int().min(1).max(20)).default({}),
});
export type BreakoutCreateInput = z.input<typeof breakoutCreateInput>;
export const breakoutBroadcastInput = z.object({ message: z.string().trim().min(1).max(500) });

export interface BreakoutRoomView {
  number: number;
  members: { userId: string; name: string }[];
}

/** `breakout:update` */
export interface BreakoutEvent {
  sessionId: string;
  type: 'opened' | 'closed' | 'broadcast';
  /** opened: the receiver's room number (null for the host, who can visit any). */
  room?: number | null;
  endsAt?: string | null;
  message?: string;
  rooms?: BreakoutRoomView[];
}

export type RecapStatus = 'WAITING' | 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED' | 'SKIPPED';
export interface SessionRecapView {
  status: RecapStatus;
  summary: string | null;
  keyPoints: string[];
  quizId: string | null;
  announcementId: string | null;
  error: string | null;
}
