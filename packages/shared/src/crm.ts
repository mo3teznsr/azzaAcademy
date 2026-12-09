import { z } from 'zod';

export const CRM_CHANNELS = ['WEBSITE', 'WHATSAPP', 'MESSENGER', 'INSTAGRAM'] as const;
export type CrmChannelName = (typeof CRM_CHANNELS)[number];
export const CRM_STAGES = ['NEW', 'CONTACTED', 'QUALIFIED', 'DEMO', 'ENROLLED', 'LOST'] as const;
export type CrmStageName = (typeof CRM_STAGES)[number];
export const CRM_STATUSES = ['OPEN', 'PENDING', 'CLOSED'] as const;
export type CrmStatusName = (typeof CRM_STATUSES)[number];

export const crmConversationsQuery = z.object({
  status: z.enum(CRM_STATUSES).optional(),
  channel: z.enum(CRM_CHANNELS).optional(),
  /** `me`, `none`, or a user id. */
  assignee: z.string().max(40).optional(),
  stage: z.enum(CRM_STAGES).optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

export const crmReplyInput = z.object({ body: z.string().trim().min(1).max(4000) });
export const crmTemplateInput = z.object({
  name: z.string().trim().min(1).max(512).regex(/^[a-z0-9_]+$/, 'Template names are lower-case letters, digits and _'),
  language: z.string().trim().min(2).max(10),
  params: z.array(z.string().max(1000)).max(20).default([]),
});
export const crmConversationPatch = z.object({ status: z.enum(CRM_STATUSES).optional(), assigneeId: z.string().min(1).nullish() });
export const crmContactPatch = z.object({
  name: z.string().trim().max(120).optional(),
  email: z.email().max(200).nullish(),
  phone: z.string().trim().max(30).nullish(),
  stage: z.enum(CRM_STAGES).optional(),
  score: z.number().int().min(0).max(100).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  userId: z.string().min(1).nullish(),
});
export const crmNoteInput = z.object({ body: z.string().trim().min(1).max(4000) });
export const crmCannedInput = z.object({ title: z.string().trim().min(1).max(80), body: z.string().trim().min(1).max(4000) });

/** Website chat widget (public). */
export const crmWidgetStartInput = z.object({
  name: z.string().trim().max(120).optional(),
  email: z.email().max(200).optional(),
  text: z.string().trim().min(1).max(2000),
  locale: z.enum(['ar', 'en']).optional(),
  /** utm_source or page path the visitor came from. */
  source: z.string().trim().max(120).optional(),
});
export const crmWidgetMessageInput = z.object({ text: z.string().trim().min(1).max(2000) });

export interface CrmMessageView {
  id: string;
  direction: 'IN' | 'OUT';
  author: 'CONTACT' | 'AGENT' | 'AI' | 'SYSTEM';
  authorName: string | null;
  body: string;
  attachments: { type: string; url?: string; name?: string }[];
  status: 'RECEIVED' | 'QUEUED' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED';
  error: string | null;
  createdAt: string;
}

export interface CrmContactView {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  userId: string | null;
  userName: string | null;
  stage: CrmStageName;
  source: string;
  score: number;
  tags: string[];
  identities: { channel: CrmChannelName; externalId: string; displayName: string | null }[];
  createdAt: string;
}

export interface CrmConversationRow {
  id: string;
  channel: CrmChannelName;
  status: CrmStatusName;
  unread: number;
  assigneeId: string | null;
  assigneeName: string | null;
  lastMessageAt: string;
  preview: string;
  contact: { id: string; name: string; stage: CrmStageName; score: number };
}

export interface CrmConversationDetail {
  conversation: CrmConversationRow & {
    /** WhatsApp: free-form replies are allowed until this time; after it only templates. null = no limit. */
    replyWindowEndsAt: string | null;
    /** The AI agent is quiet here (handed off, or paused by staff). */
    aiPaused: boolean;
    handoffReason: string | null;
    /** The agent's suggested reply, for staff to send or edit. */
    aiDraft: string | null;
  };
  contact: CrmContactView;
  messages: CrmMessageView[];
  notes: { id: string; authorName: string; body: string; createdAt: string }[];
}

export interface CrmOverview {
  channels: Record<CrmChannelName, boolean>;
  open: number;
  unassigned: number;
  unread: number;
  stages: Record<CrmStageName, number>;
  /** Median minutes to the first staff/AI reply over the last 30 days. */
  medianFirstReplyMin: number | null;
  /** The AI agent over the last 30 days. */
  ai: { configured: boolean; replies: number; handoffs: number; aiOnlyConversations: number; enrolledWithAi: number };
}

export const CRM_AGENT_MODES = ['OFF', 'SUGGEST', 'AUTO'] as const;
export type CrmAgentMode = (typeof CRM_AGENT_MODES)[number];

export const crmAgentSettingsInput = z.object({
  modes: z.partialRecord(z.enum(CRM_CHANNELS), z.enum(CRM_AGENT_MODES)).optional(),
  instructions: z.string().max(4000).optional(),
  allowedCoupons: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  handoffKeywords: z.array(z.string().trim().min(1).max(40)).max(50).optional(),
  maxRepliesPerHour: z.number().int().min(1).max(60).optional(),
});
export type CrmAgentSettingsInput = z.infer<typeof crmAgentSettingsInput>;

export interface CrmAgentSettingsView {
  modes: Record<CrmChannelName, CrmAgentMode>;
  instructions: string;
  allowedCoupons: string[];
  handoffKeywords: string[];
  maxRepliesPerHour: number;
  /** Words that always hand off, built in (shown so staff know). */
  builtInHandoffKeywords: string[];
}

/** `crm:message` (to admins). */
export interface CrmMessageEvent {
  conversationId: string;
  message: CrmMessageView;
}
