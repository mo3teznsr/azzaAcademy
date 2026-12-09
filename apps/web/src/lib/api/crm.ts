import type { CrmChannelName, CrmConversationDetail, CrmConversationRow, CrmMessageView, CrmOverview, CrmStageName, CrmStatusName, CrmAgentSettingsInput, CrmAgentSettingsView } from '@azza/shared';
import { API_URL, http, items } from './client';

const base = '/api/v1/admin/crm';

export const crmApi = {
  overview: () => http.get<CrmOverview>(base),
  conversations: (q: { status?: CrmStatusName; channel?: CrmChannelName; assignee?: string; stage?: CrmStageName; q?: string; page?: number }) =>
    http.get<{ items: CrmConversationRow[]; total: number; page: number; pageSize: number }>(`${base}/conversations`, q),
  conversation: (id: string) => http.get<CrmConversationDetail>(`${base}/conversations/${id}`),
  update: (id: string, patch: { status?: CrmStatusName; assigneeId?: string | null }) => http.patch<CrmConversationDetail>(`${base}/conversations/${id}`, patch),
  reply: (id: string, body: string) => http.post<CrmMessageView>(`${base}/conversations/${id}/reply`, { body }),
  template: (id: string, t: { name: string; language: string; params: string[] }) => http.post<CrmMessageView>(`${base}/conversations/${id}/template`, t),
  updateContact: (id: string, patch: { name?: string; email?: string | null; phone?: string | null; stage?: CrmStageName; score?: number; tags?: string[] }) => http.patch<{ ok: true }>(`${base}/contacts/${id}`, patch),
  addNote: (id: string, body: string) => http.post<unknown>(`${base}/contacts/${id}/notes`, { body }),
  canned: () => items(http.get<{ items: { id: string; title: string; body: string }[] }>(`${base}/canned`)),
  addCanned: (title: string, body: string) => http.post<{ id: string; title: string; body: string }>(`${base}/canned`, { title, body }),
  deleteCanned: (id: string) => http.del<void>(`${base}/canned/${id}`),
  agent: () => http.get<CrmAgentSettingsView & { configured: boolean }>(`${base}/agent`),
  saveAgent: (patch: CrmAgentSettingsInput) => http.put<CrmAgentSettingsView>(`${base}/agent`, patch),
  aiPause: (id: string) => http.post<CrmConversationDetail>(`${base}/conversations/${id}/ai/pause`, {}),
  aiResume: (id: string) => http.post<CrmConversationDetail>(`${base}/conversations/${id}/ai/resume`, {}),
  aiDraft: (id: string) => http.post<{ action: string; reason?: string; text?: string }>(`${base}/conversations/${id}/ai/draft`, {}),
};

export interface WidgetMessage {
  id: string;
  mine: boolean;
  body: string;
  createdAt: string;
}

/** Website chat bubble (public, no cookies): the visitor's secret token rides in X-Chat-Token. */
export const chatWidgetApi = {
  async start(input: { name?: string; email?: string; text: string; locale?: 'ar' | 'en'; source?: string }) {
    const res = await fetch(`${API_URL}/api/v1/crm/widget/start`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
    if (!res.ok) throw new Error(String(res.status));
    return (await res.json()) as { token: string; conversationId: string; messages: WidgetMessage[] };
  },
  async send(token: string, text: string) {
    const res = await fetch(`${API_URL}/api/v1/crm/widget/messages`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Chat-Token': token }, body: JSON.stringify({ text }) });
    if (!res.ok) throw new Error(String(res.status));
  },
  async messages(token: string) {
    const res = await fetch(`${API_URL}/api/v1/crm/widget/messages`, { headers: { 'X-Chat-Token': token }, cache: 'no-store' });
    if (!res.ok) throw new Error(String(res.status));
    return (await res.json()) as { status: string; messages: WidgetMessage[] };
  },
};
