import { z } from 'zod';

export const assistantMessageInput = z.object({
  /** Omit to start a new conversation. */
  threadId: z.string().min(1).optional(),
  text: z.string().trim().min(1).max(4000),
});
export type AssistantMessageInput = z.infer<typeof assistantMessageInput>;

export const assistantRatingInput = z.object({ rating: z.union([z.literal(1), z.literal(-1), z.null()]) });

export interface AssistantCitation {
  n: number;
  title: string;
  kind: string;
  refId: string | null;
}

export interface AssistantMessageView {
  id: string;
  role: 'USER' | 'ASSISTANT' | 'TOOL';
  content: string;
  /** ASSISTANT turns that called tools: the tool names (shown as "Checked your schedule…"). */
  tools: string[];
  /** TOOL turns: which tool ran. */
  toolName: string | null;
  citations: AssistantCitation[];
  rating: number | null;
  createdAt: string;
}

export interface AssistantActionView {
  id: string;
  tool: string;
  summary: string;
  status: 'PENDING' | 'CANCELLED' | 'EXECUTED' | 'FAILED' | 'EXPIRED';
  expiresAt: string;
  error: string | null;
}

export interface AssistantThreadView {
  id: string;
  title: string;
  updatedAt: string;
}

export interface AssistantTurn {
  thread: AssistantThreadView;
  messages: AssistantMessageView[];
  pendingActions: AssistantActionView[];
}
