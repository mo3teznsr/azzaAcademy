import type { KnowledgeArticleInput, KnowledgeKind, KnowledgeOverview, KnowledgeSearchInput, KnowledgeSearchResult, KnowledgeSourcePatch, KnowledgeSourceView, KnowledgeStatus, KnowledgeVisibility } from '@azza/shared';
import { http, request } from './client';

const base = '/api/v1/admin/knowledge';

/** Admin › Knowledge base: what the AI can search, its indexing status, and a search tester. */
export const knowledgeAdminApi = {
  overview: () => http.get<KnowledgeOverview>(base),
  sources: (p: { kind?: KnowledgeKind; status?: KnowledgeStatus; q?: string; page?: number }) =>
    http.get<{ items: KnowledgeSourceView[]; total: number; page: number; pageSize: number }>(`${base}/sources`, p),
  addArticle: (input: KnowledgeArticleInput) => http.post<KnowledgeSourceView>(`${base}/articles`, input),
  uploadFile: (file: File, meta: { title?: string; visibility: KnowledgeVisibility; courseId?: string | null }) => {
    const form = new FormData();
    form.append('file', file);
    if (meta.title) form.append('title', meta.title);
    form.append('visibility', meta.visibility);
    if (meta.courseId) form.append('courseId', meta.courseId);
    return request<KnowledgeSourceView>(`${base}/files`, { method: 'POST', form });
  },
  update: (id: string, patch: KnowledgeSourcePatch) => http.patch<KnowledgeSourceView>(`${base}/sources/${id}`, patch),
  remove: (id: string) => http.del<void>(`${base}/sources/${id}`),
  reindex: (id: string) => http.post<{ queued: number }>(`${base}/sources/${id}/reindex`),
  reindexAll: () => http.post<{ queued: number }>(`${base}/reindex`),
  sync: () => http.post<{ queued: number; removed: number; requeuedForModel: number }>(`${base}/sync`),
  search: (input: KnowledgeSearchInput) => http.post<KnowledgeSearchResult>(`${base}/search`, input),
};
