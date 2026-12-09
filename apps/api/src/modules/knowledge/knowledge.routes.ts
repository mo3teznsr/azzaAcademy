import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { knowledgeArticleInput, knowledgeListQuery, knowledgeSearchInput, knowledgeSourcePatch, KNOWLEDGE_VISIBILITIES, MAX_KNOWLEDGE_FILE_BYTES, type KnowledgeSearchResult, type KnowledgeSourceView } from '@azza/shared';
import { z } from 'zod';
import { AppError, BusinessRuleError, NotFoundError } from '../../core/errors';
import type { FileStorage } from '../../core/ports';
import { currentUser, requireRole } from '../../http/middleware';
import type { AppEnv } from '../../http/types';
import { validate } from '../../http/validate';
import { contentFile, DOCUMENT_TYPES } from '../content/submission-file';
import type { KnowledgeSourceRow } from './knowledge.repository';
import type { KnowledgeService } from './knowledge.service';

const PAGE_SIZE = 25;

/** What admins can add as knowledge files (documents, slides, sheets, images for OCR, text). */
export const KNOWLEDGE_FILE_RULE = {
  code: 'KNOWLEDGE_FILE_INVALID',
  label: 'document',
  maxBytes: MAX_KNOWLEDGE_FILE_BYTES,
  types: { ...Object.fromEntries(Object.entries(DOCUMENT_TYPES).filter(([ext]) => ext !== 'zip')), html: 'text/html', csv: 'text/csv' },
};

const toView = (s: KnowledgeSourceRow): KnowledgeSourceView => ({
  id: s.id,
  kind: s.kind,
  refId: s.refId,
  title: s.title,
  courseId: s.courseId,
  visibility: s.visibility,
  fileName: s.fileName,
  status: s.status,
  error: s.error,
  chunkCount: s.chunkCount,
  embeddingModel: s.embeddingModel,
  indexedAt: s.indexedAt?.toISOString() ?? null,
  updatedAt: s.updatedAt.toISOString(),
});

const fileMeta = z.object({ title: z.string().trim().min(2).max(200).optional(), visibility: z.enum(KNOWLEDGE_VISIBILITIES), courseId: z.string().min(1).nullish() });

export interface KnowledgeRouteDeps {
  service: KnowledgeService;
  storage?: Pick<FileStorage, 'save'>;
  findUser: (email: string) => Promise<{ id: string; role: 'ADMIN' | 'TEACHER' | 'STUDENT'; email: string } | null>;
}

/** Mounted at /api/v1/admin/knowledge (admins only). */
export function adminKnowledgeRoutes({ service, storage, findUser }: KnowledgeRouteDeps) {
  return new Hono<AppEnv>()
    .use('*', requireRole('ADMIN'))
    .get('/', async (c) => c.json(await service.overview()))
    .get('/sources', validate('query', knowledgeListQuery), async (c) => {
      const q = c.req.valid('query');
      const r = await service.list({ ...q, pageSize: PAGE_SIZE });
      return c.json({ items: r.items.map(toView), total: r.total, page: q.page, pageSize: PAGE_SIZE });
    })
    .post('/articles', validate('json', knowledgeArticleInput), async (c) => {
      const b = c.req.valid('json');
      return c.json(toView(await service.addArticle({ ...b, courseId: b.courseId ?? null }, currentUser(c))), 201);
    })
    .post(
      '/files',
      bodyLimit({
        maxSize: MAX_KNOWLEDGE_FILE_BYTES + 1024 * 1024,
        onError: () => {
          throw new BusinessRuleError('The file is larger than 50 MB', 'KNOWLEDGE_FILE_INVALID', { reason: 'TOO_LARGE' });
        },
      }),
      async (c) => {
        if (!storage) throw new AppError('File storage is not configured', 500, 'STORAGE_UNAVAILABLE');
        const form = await c.req.parseBody();
        const file = form.file;
        if (!(file instanceof File)) throw new BusinessRuleError('Attach the file as a multipart `file` field', 'KNOWLEDGE_FILE_INVALID', { reason: 'MISSING' });
        const meta = fileMeta.parse({ title: form.title || undefined, visibility: form.visibility, courseId: form.courseId || null });
        const { extension, contentType } = contentFile(KNOWLEDGE_FILE_RULE, { type: file.type, size: file.size, name: file.name });
        const stored = await storage.save({ folder: 'knowledge', extension, contentType, bytes: new Uint8Array(await file.arrayBuffer()) });
        // The stored key decides the converter's file type, so keep the extension on the name we pass along.
        const base = file.name.replace(/\.[^.]+$/, '').slice(0, 150) || 'document';
        const row = await service.addFile({ title: meta.title ?? base, fileUrl: stored.url, fileName: `${base}.${extension}`, visibility: meta.visibility, courseId: meta.courseId ?? null }, currentUser(c));
        return c.json(toView(row), 201);
      },
    )
    .patch('/sources/:id', validate('json', knowledgeSourcePatch), async (c) => c.json(toView(await service.updateSource(c.req.param('id'), c.req.valid('json'), currentUser(c)))))
    .delete('/sources/:id', async (c) => {
      await service.deleteSource(c.req.param('id'), currentUser(c));
      return c.body(null, 204);
    })
    .post('/sources/:id/reindex', async (c) => c.json(await service.reindex(c.req.param('id'), currentUser(c))))
    .post('/reindex', async (c) => c.json(await service.reindex(undefined, currentUser(c))))
    .post('/sync', async (c) => c.json(await service.sync()))
    .post('/search', validate('json', knowledgeSearchInput), async (c) => {
      const b = c.req.valid('json');
      const me = currentUser(c);
      let as: { id: string; role: 'ADMIN' | 'TEACHER' | 'STUDENT'; email: string } | null = { id: me.id, role: me.role, email: me.email };
      if (b.asUserEmail) {
        as = await findUser(b.asUserEmail);
        if (!as) throw new NotFoundError('User', b.asUserEmail);
      }
      const r = await service.search(b.query, as);
      let answer: KnowledgeSearchResult['answer'] = null;
      if (b.answer) {
        const a = await service.answer(b.query, as);
        answer = { text: a.answer, model: a.model };
      }
      const out: KnowledgeSearchResult = { hits: r.hits, usedVectors: r.usedVectors, as: { email: as?.email ?? null, role: as?.role ?? 'PUBLIC' }, answer };
      return c.json(out);
    });
}
