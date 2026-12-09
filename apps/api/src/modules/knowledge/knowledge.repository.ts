import { Prisma } from '../../generated/prisma/client';
import type { Db } from '../../infrastructure/db';

export type KnowledgeKind = 'LESSON' | 'COURSE' | 'BLOG' | 'MATERIAL' | 'ARTICLE' | 'FILE';
export type KnowledgeVisibility = 'PUBLIC' | 'COURSE' | 'STAFF' | 'ADMIN';
export type KnowledgeStatus = 'PENDING' | 'PROCESSING' | 'READY' | 'FAILED';

export interface KnowledgeSourceRow {
  id: string;
  kind: KnowledgeKind;
  refId: string | null;
  title: string;
  courseId: string | null;
  visibility: KnowledgeVisibility;
  body: string | null;
  fileUrl: string | null;
  fileName: string | null;
  status: KnowledgeStatus;
  error: string | null;
  contentHash: string | null;
  embeddingModel: string | null;
  chunkCount: number;
  sourceUpdatedAt: Date | null;
  indexedAt: Date | null;
  attempts: number;
  createdAt: Date;
  updatedAt: Date;
}

/** App content the sync job mirrors (one row per lesson, course, post or material). */
export interface AppSourceRef {
  kind: Exclude<KnowledgeKind, 'ARTICLE' | 'FILE'>;
  refId: string;
  title: string;
  courseId: string | null;
  visibility: KnowledgeVisibility;
  updatedAt: Date;
}

export interface NewChunk {
  ord: number;
  heading: string;
  text: string;
  tokenCount: number;
  /** Unit-length vector, or null when no embedding model is set (keyword search still works). */
  embedding: number[] | null;
}

/** Who is asking: everything search returns must pass this. */
export interface KnowledgeFilter {
  /** Admins see everything. */
  all: boolean;
  staff: boolean;
  /** Courses the user can open. */
  courseIds: string[];
}

export interface ChunkHit {
  id: string;
  score: number;
}

export interface ChunkWithSource {
  id: string;
  sourceId: string;
  ord: number;
  heading: string;
  text: string;
  courseId: string | null;
  visibility: KnowledgeVisibility;
  sourceKind: KnowledgeKind;
  sourceRefId: string | null;
  sourceTitle: string;
}

export interface SourceListQuery {
  kind?: KnowledgeKind;
  status?: KnowledgeStatus;
  q?: string;
  page: number;
  pageSize: number;
}

export interface KnowledgeStats {
  byStatus: Record<KnowledgeStatus, number>;
  chunks: number;
  embeddedChunks: number;
}

export interface KnowledgeRepository {
  /** Inserts or updates an app source; it goes back to PENDING when new, changed since it was indexed, or re-scoped. Returns whether it was queued. */
  upsertAppSource(ref: AppSourceRef): Promise<boolean>;
  /** Deletes app sources of a kind whose content no longer exists (or is no longer indexable). Returns how many. */
  deleteAppSourcesExcept(kind: AppSourceRef['kind'], keepRefIds: string[]): Promise<number>;
  createSource(data: Pick<KnowledgeSourceRow, 'kind' | 'title' | 'courseId' | 'visibility' | 'body' | 'fileUrl' | 'fileName'> & { createdById: string | null }): Promise<KnowledgeSourceRow>;
  updateSource(id: string, data: Partial<Pick<KnowledgeSourceRow, 'title' | 'courseId' | 'visibility' | 'body' | 'status' | 'error'>>): Promise<KnowledgeSourceRow>;
  deleteSource(id: string): Promise<void>;
  getSource(id: string): Promise<KnowledgeSourceRow | null>;
  listSources(q: SourceListQuery): Promise<{ items: KnowledgeSourceRow[]; total: number }>;
  stats(): Promise<KnowledgeStats>;
  /** Moves up to `limit` PENDING sources (and PROCESSING ones stuck since before `staleBefore`) to PROCESSING and returns them. Safe across instances. */
  claim(limit: number, staleBefore: Date): Promise<KnowledgeSourceRow[]>;
  /** Re-queues every READY or FAILED source not embedded with `model` (the admin changed the embedding model). */
  requeueForModel(model: string | null): Promise<number>;
  /** Re-queues one source, or all when `id` is omitted. */
  requeue(id?: string): Promise<number>;
  /** Swaps the source's chunks in one transaction and marks it READY. */
  saveChunks(sourceId: string, chunks: NewChunk[], meta: { contentHash: string; embeddingModel: string | null; courseId: string | null; visibility: KnowledgeVisibility; at: Date; title?: string }): Promise<void>;
  /** Content unchanged: just mark READY again. */
  markUnchanged(sourceId: string, at: Date): Promise<void>;
  /** Back to PENDING (retry) or FAILED after too many attempts. */
  markFailed(sourceId: string, error: string, retry: boolean): Promise<void>;
  /** Nearest chunks with cosine ≥ `minScore` (below it a chunk is a neighbour, not a match). */
  vectorSearch(query: number[], model: string, filter: KnowledgeFilter, limit: number, minScore: number): Promise<ChunkHit[]>;
  textSearch(query: string, filter: KnowledgeFilter, limit: number): Promise<ChunkHit[]>;
  chunks(ids: string[]): Promise<ChunkWithSource[]>;
}

const STATUSES: KnowledgeStatus[] = ['PENDING', 'PROCESSING', 'READY', 'FAILED'];

/** SQL for the visibility rule, against `c` (KnowledgeChunk). */
function visibilitySql(f: KnowledgeFilter): Prisma.Sql {
  if (f.all) return Prisma.sql`TRUE`;
  const parts = [Prisma.sql`c."visibility" = 'PUBLIC'`];
  if (f.staff) parts.push(Prisma.sql`c."visibility" = 'STAFF'`);
  if (f.courseIds.length) parts.push(Prisma.sql`(c."visibility" = 'COURSE' AND c."courseId" IN (${Prisma.join(f.courseIds)}))`);
  return Prisma.sql`(${Prisma.join(parts, ' OR ')})`;
}

const toReal = (v: number[]) => `{${v.map((x) => (Number.isFinite(x) ? x.toFixed(7) : '0')).join(',')}}`;

export class PrismaKnowledgeRepository implements KnowledgeRepository {
  constructor(private readonly db: Db) {}

  async upsertAppSource(ref: AppSourceRef) {
    const existing = await this.db.knowledgeSource.findUnique({ where: { kind_refId: { kind: ref.kind, refId: ref.refId } } });
    if (!existing) {
      await this.db.knowledgeSource.create({ data: { kind: ref.kind, refId: ref.refId, title: ref.title, courseId: ref.courseId, visibility: ref.visibility, sourceUpdatedAt: ref.updatedAt } });
      return true;
    }
    const changed = !existing.sourceUpdatedAt || existing.sourceUpdatedAt.getTime() !== ref.updatedAt.getTime();
    const rescoped = existing.courseId !== ref.courseId || existing.visibility !== ref.visibility;
    const renamed = existing.title !== ref.title;
    if (!changed && !rescoped && !renamed) return false;
    const requeue = (changed || rescoped) && existing.status !== 'PROCESSING';
    await this.db.knowledgeSource.update({
      where: { id: existing.id },
      data: { title: ref.title, courseId: ref.courseId, visibility: ref.visibility, sourceUpdatedAt: ref.updatedAt, ...(requeue && { status: 'PENDING', attempts: 0, error: null }) },
    });
    // A new scope must reach the chunks at once: search filters on them.
    if (rescoped) await this.db.knowledgeChunk.updateMany({ where: { sourceId: existing.id }, data: { courseId: ref.courseId, visibility: ref.visibility } });
    return requeue;
  }

  async deleteAppSourcesExcept(kind: AppSourceRef['kind'], keepRefIds: string[]) {
    const r = await this.db.knowledgeSource.deleteMany({ where: { kind, refId: { notIn: keepRefIds } } });
    return r.count;
  }

  createSource(data: Parameters<KnowledgeRepository['createSource']>[0]) {
    return this.db.knowledgeSource.create({ data }) as Promise<KnowledgeSourceRow>;
  }

  async updateSource(id: string, data: Parameters<KnowledgeRepository['updateSource']>[1]) {
    const row = (await this.db.knowledgeSource.update({ where: { id }, data })) as KnowledgeSourceRow;
    if (data.courseId !== undefined || data.visibility !== undefined) {
      await this.db.knowledgeChunk.updateMany({ where: { sourceId: id }, data: { courseId: row.courseId, visibility: row.visibility } });
    }
    return row;
  }

  async deleteSource(id: string) {
    await this.db.knowledgeSource.delete({ where: { id } });
  }

  getSource(id: string) {
    return this.db.knowledgeSource.findUnique({ where: { id } }) as Promise<KnowledgeSourceRow | null>;
  }

  async listSources(q: SourceListQuery) {
    const where = {
      ...(q.kind && { kind: q.kind }),
      ...(q.status && { status: q.status }),
      ...(q.q && { title: { contains: q.q, mode: 'insensitive' as const } }),
    };
    const [items, total] = await Promise.all([
      this.db.knowledgeSource.findMany({ where, orderBy: [{ updatedAt: 'desc' }], skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      this.db.knowledgeSource.count({ where }),
    ]);
    return { items: items as KnowledgeSourceRow[], total };
  }

  async stats(): Promise<KnowledgeStats> {
    const [groups, chunks, embedded] = await Promise.all([
      this.db.knowledgeSource.groupBy({ by: ['status'], _count: true }),
      this.db.knowledgeChunk.count(),
      this.db.knowledgeChunk.count({ where: { embeddingModel: { not: null } } }),
    ]);
    const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<KnowledgeStatus, number>;
    for (const g of groups) byStatus[g.status] = g._count;
    return { byStatus, chunks, embeddedChunks: embedded };
  }

  async claim(limit: number, staleBefore: Date) {
    const rows = await this.db.$queryRaw<{ id: string }[]>`
      UPDATE "KnowledgeSource" SET "status" = 'PROCESSING', "attempts" = "attempts" + 1, "updatedAt" = now()
      WHERE "id" IN (
        SELECT "id" FROM "KnowledgeSource"
        WHERE "status" = 'PENDING' OR ("status" = 'PROCESSING' AND "updatedAt" < ${staleBefore})
        ORDER BY "updatedAt" ASC
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      RETURNING "id"`;
    if (!rows.length) return [];
    return (await this.db.knowledgeSource.findMany({ where: { id: { in: rows.map((r) => r.id) } } })) as KnowledgeSourceRow[];
  }

  async requeueForModel(model: string | null) {
    const r = await this.db.knowledgeSource.updateMany({
      where: { status: { in: ['READY', 'FAILED'] }, chunkCount: { gt: 0 }, NOT: { embeddingModel: model } },
      data: { status: 'PENDING', attempts: 0, error: null },
    });
    return r.count;
  }

  async requeue(id?: string) {
    const r = await this.db.knowledgeSource.updateMany({ where: { ...(id && { id }), status: { not: 'PROCESSING' } }, data: { status: 'PENDING', attempts: 0, error: null, contentHash: null } });
    return r.count;
  }

  async saveChunks(sourceId: string, chunks: NewChunk[], meta: Parameters<KnowledgeRepository['saveChunks']>[2]) {
    await this.db.$transaction(async (tx) => {
      await tx.knowledgeChunk.deleteMany({ where: { sourceId } });
      for (const c of chunks) {
        await tx.$executeRaw`
          INSERT INTO "KnowledgeChunk" ("id", "sourceId", "ord", "heading", "text", "tokenCount", "embedding", "embeddingModel", "courseId", "visibility")
          VALUES (${crypto.randomUUID()}, ${sourceId}, ${c.ord}, ${c.heading}, ${c.text}, ${c.tokenCount},
                  ${c.embedding ? toReal(c.embedding) : '{}'}::real[], ${c.embedding ? meta.embeddingModel : null},
                  ${meta.courseId}, ${meta.visibility}::"KnowledgeVisibility")`;
      }
      await tx.knowledgeSource.update({
        where: { id: sourceId },
        data: { status: 'READY', error: null, attempts: 0, contentHash: meta.contentHash, embeddingModel: meta.embeddingModel, chunkCount: chunks.length, indexedAt: meta.at, ...(meta.title && { title: meta.title }) },
      });
    });
  }

  async markUnchanged(sourceId: string, at: Date) {
    await this.db.knowledgeSource.update({ where: { id: sourceId }, data: { status: 'READY', error: null, attempts: 0, indexedAt: at } });
  }

  async markFailed(sourceId: string, error: string, retry: boolean) {
    await this.db.knowledgeSource.update({ where: { id: sourceId }, data: { status: retry ? 'PENDING' : 'FAILED', error: error.slice(0, 500) } });
  }

  async vectorSearch(query: number[], model: string, filter: KnowledgeFilter, limit: number, minScore: number) {
    // Exact scan (no ANN index): fine up to tens of thousands of chunks. The vectors are unit length, so dot = cosine.
    const q = toReal(query);
    return this.db.$queryRaw<ChunkHit[]>`
      SELECT * FROM (
        SELECT c."id", knowledge_dot(c."embedding", ${q}::real[]) AS "score"
        FROM "KnowledgeChunk" c
        WHERE c."embeddingModel" = ${model} AND cardinality(c."embedding") = ${query.length} AND ${visibilitySql(filter)}
      ) s
      WHERE s."score" >= ${minScore}
      ORDER BY s."score" DESC
      LIMIT ${limit}`;
  }

  async textSearch(query: string, filter: KnowledgeFilter, limit: number) {
    // websearch_to_tsquery accepts any user text without syntax errors; OR-ing the words keeps recall for short questions.
    return this.db.$queryRaw<ChunkHit[]>`
      WITH q AS (SELECT replace(websearch_to_tsquery('simple', knowledge_normalize(${query}))::text, ' & ', ' | ')::tsquery AS tsq)
      SELECT c."id", ts_rank_cd(c."tsv", q.tsq)::double precision AS "score"
      FROM "KnowledgeChunk" c, q
      WHERE q.tsq IS NOT NULL AND c."tsv" @@ q.tsq AND ${visibilitySql(filter)}
      ORDER BY "score" DESC
      LIMIT ${limit}`;
  }

  async chunks(ids: string[]) {
    if (!ids.length) return [];
    const rows = await this.db.knowledgeChunk.findMany({
      where: { id: { in: ids } },
      select: { id: true, sourceId: true, ord: true, heading: true, text: true, courseId: true, visibility: true, source: { select: { kind: true, refId: true, title: true } } },
    });
    return rows.map(({ source, ...r }) => ({ ...r, sourceKind: source.kind, sourceRefId: source.refId, sourceTitle: source.title }));
  }
}
