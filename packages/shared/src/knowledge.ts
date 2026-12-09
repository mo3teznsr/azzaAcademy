import { z } from 'zod';

export const KNOWLEDGE_KINDS = ['LESSON', 'COURSE', 'BLOG', 'MATERIAL', 'ARTICLE', 'FILE'] as const;
export type KnowledgeKind = (typeof KNOWLEDGE_KINDS)[number];
export const KNOWLEDGE_VISIBILITIES = ['PUBLIC', 'COURSE', 'STAFF', 'ADMIN'] as const;
export type KnowledgeVisibility = (typeof KNOWLEDGE_VISIBILITIES)[number];
export const KNOWLEDGE_STATUSES = ['PENDING', 'PROCESSING', 'READY', 'FAILED'] as const;
export type KnowledgeStatus = (typeof KNOWLEDGE_STATUSES)[number];

/** Upload limit for knowledge-base files. */
export const MAX_KNOWLEDGE_FILE_BYTES = 50 * 1024 * 1024;

const scope = {
  visibility: z.enum(KNOWLEDGE_VISIBILITIES),
  courseId: z.string().min(1).nullish(),
};
const needsCourse = (v: { visibility?: KnowledgeVisibility; courseId?: string | null }) => v.visibility !== 'COURSE' || !!v.courseId;

export const knowledgeArticleInput = z
  .object({ title: z.string().trim().min(2).max(200), body: z.string().trim().min(1).max(200_000), ...scope })
  .refine(needsCourse, { path: ['courseId'], message: 'Pick the course that can see this' });
export type KnowledgeArticleInput = z.infer<typeof knowledgeArticleInput>;

export const knowledgeSourcePatch = z
  .object({ title: z.string().trim().min(2).max(200).optional(), body: z.string().trim().min(1).max(200_000).optional(), visibility: z.enum(KNOWLEDGE_VISIBILITIES).optional(), courseId: z.string().min(1).nullish() })
  .refine((v) => v.visibility === undefined || needsCourse(v), { path: ['courseId'], message: 'Pick the course that can see this' });
export type KnowledgeSourcePatch = z.infer<typeof knowledgeSourcePatch>;

export const knowledgeListQuery = z.object({
  kind: z.enum(KNOWLEDGE_KINDS).optional(),
  status: z.enum(KNOWLEDGE_STATUSES).optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

/** Admin search tester: optionally search as another user to check what they would get back. */
export const knowledgeSearchInput = z.object({
  query: z.string().trim().min(1).max(1000),
  asUserEmail: z.email().max(200).optional(),
  answer: z.boolean().default(false),
});
export type KnowledgeSearchInput = z.input<typeof knowledgeSearchInput>;

export interface KnowledgeSourceView {
  id: string;
  kind: KnowledgeKind;
  refId: string | null;
  title: string;
  courseId: string | null;
  visibility: KnowledgeVisibility;
  fileName: string | null;
  status: KnowledgeStatus;
  error: string | null;
  chunkCount: number;
  embeddingModel: string | null;
  indexedAt: string | null;
  updatedAt: string;
}

export interface KnowledgeOverview {
  byStatus: Record<KnowledgeStatus, number>;
  chunks: number;
  embeddedChunks: number;
  /** The model assigned to Embeddings in Admin › AI; null = keyword search only. */
  embeddingModel: string | null;
  /** `markitdown` when the converter service is configured, else `plain-text` (text files only). */
  converter: string;
}

export interface KnowledgeHit {
  chunkId: string;
  sourceId: string;
  kind: KnowledgeKind;
  refId: string | null;
  title: string;
  heading: string;
  text: string;
  courseId: string | null;
  visibility: KnowledgeVisibility;
  score: number;
  matchedBy: ('vector' | 'text')[];
}

export interface KnowledgeSearchResult {
  hits: KnowledgeHit[];
  usedVectors: boolean;
  /** Who the search ran as. */
  as: { email: string | null; role: 'ADMIN' | 'TEACHER' | 'STUDENT' | 'PUBLIC' };
  answer: { text: string; model: string | null } | null;
}
