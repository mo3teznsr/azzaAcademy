import type { AssistantActionView, AssistantMessageView, AssistantThreadView, AssistantTurn } from '@azza/shared';
import { http, items } from './client';

const base = '/api/v1/assistant';

export const assistantApi = {
  threads: () => items(http.get<{ items: AssistantThreadView[] }>(`${base}/threads`)),
  thread: (id: string) => http.get<AssistantTurn>(`${base}/threads/${id}`),
  deleteThread: (id: string) => http.del<void>(`${base}/threads/${id}`),
  send: (text: string, threadId?: string) => http.post<AssistantTurn>(`${base}/messages`, { text, threadId }),
  rate: (messageId: string, rating: 1 | -1 | null) => http.put<void>(`${base}/messages/${messageId}/rating`, { rating }),
  confirm: (actionId: string) => http.post<{ action: AssistantActionView; message: AssistantMessageView }>(`${base}/actions/${actionId}/confirm`),
  cancel: (actionId: string) => http.post<AssistantActionView>(`${base}/actions/${actionId}/cancel`),
};
