/**
 * Runs the knowledge repository's raw SQL against a real Postgres (vector and full-text search, visibility filters, job
 * claiming). Skipped unless KNOWLEDGE_TEST_DATABASE_URL points at a migrated database; it only touches rows it creates.
 *   KNOWLEDGE_TEST_DATABASE_URL=postgresql://…/azza_dev bun test test/knowledge-db.test.ts
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { createDb, type Db } from '../src/infrastructure/db';
import { PrismaKnowledgeRepository } from '../src/modules/knowledge/knowledge.repository';
import { normalize } from '../src/modules/knowledge/knowledge.service';

const url = process.env.KNOWLEDGE_TEST_DATABASE_URL;
const run = url ? describe : describe.skip;
const TAG = `kbtest-${Date.now()}`;

run('knowledge SQL (Postgres)', () => {
  let db: Db;
  let repo: PrismaKnowledgeRepository;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    db = createDb(url!);
    repo = new PrismaKnowledgeRepository(db);
    const make = async (key: string, visibility: 'PUBLIC' | 'COURSE' | 'STAFF' | 'ADMIN', courseId: string | null, text: string, vec: number[]) => {
      const s = await repo.createSource({ kind: 'ARTICLE', title: `${TAG} ${key}`, body: text, visibility, courseId, fileUrl: null, fileName: null, createdById: null });
      ids[key] = s.id;
      await repo.saveChunks(s.id, [{ ord: 0, heading: key, text, tokenCount: 10, embedding: normalize(vec) }], { contentHash: 'h', embeddingModel: `${TAG}-model`, courseId, visibility, at: new Date() });
    };
    await make('public', 'PUBLIC', null, 'Refund policy: payments can be refunded within 14 days.', [1, 0, 0]);
    await make('courseA', 'COURSE', `${TAG}-A`, 'Python variables store values. المتغيرات في بايثون', [0, 1, 0]);
    await make('courseB', 'COURSE', `${TAG}-B`, 'Python loops repeat code.', [0, 0.9, 0.1]);
    await make('staff', 'STAFF', null, 'Staff refund approvals over 1000 AED need a second admin.', [0.9, 0, 0.1]);
    await make('admin', 'ADMIN', null, 'Admin-only refund ledger notes.', [0.95, 0.05, 0]);
  });

  afterAll(async () => {
    await db.knowledgeSource.deleteMany({ where: { title: { startsWith: TAG } } });
    await db.$disconnect();
  });

  const model = () => `${TAG}-model`;
  // Only this run's rows: the database may hold real indexed content too.
  const titles = async (hits: { id: string }[]) =>
    (await repo.chunks(hits.map((h) => h.id))).filter((c) => c.sourceTitle.startsWith(TAG)).map((c) => c.sourceTitle.replace(`${TAG} `, '')).sort();

  test('vector search ranks by cosine and respects visibility and the minimum score', async () => {
    const student = { all: false, staff: false, courseIds: [`${TAG}-A`] };
    const hits = await repo.vectorSearch(normalize([0, 1, 0]), model(), student, 50, 0.25);
    expect(await titles(hits)).toEqual(['courseA']);
    expect(hits[0]!.score).toBeCloseTo(1, 5);
    const all = await repo.vectorSearch(normalize([1, 0, 0]), model(), { all: true, staff: true, courseIds: [] }, 10, 0.25);
    expect(await titles(all)).toEqual(['admin', 'public', 'staff']);
    // A vector of another length is never compared.
    expect(await repo.vectorSearch([1, 0], model(), { all: true, staff: true, courseIds: [] }, 10, 0)).toEqual([]);
  });

  test('full-text search works in English and Arabic, any user text, filtered by role', async () => {
    const visitor = { all: false, staff: false, courseIds: [] };
    const teacher = { all: false, staff: true, courseIds: [] };
    expect(await titles(await repo.textSearch('refunds refund', visitor, 50))).toEqual(['public']);
    expect(await titles(await repo.textSearch('refund', teacher, 50))).toEqual(['public', 'staff']);
    expect(await titles(await repo.textSearch('المتغيرات', { all: false, staff: false, courseIds: [`${TAG}-A`] }, 10))).toEqual(['courseA']);
    // Vowel marks and letter variants don't matter: "المتغيّرات" (with a shadda) finds the plain spelling.
    expect(await titles(await repo.textSearch('المتغيّرات', { all: false, staff: false, courseIds: [`${TAG}-A`] }, 10))).toEqual(['courseA']);
    // Punctuation and operators in user text never cause a syntax error.
    expect(await repo.textSearch(`"refund" OR -( ) & | ! :*`, visitor, 10)).toBeArray();
  });

  test('claim takes pending sources once, even when called concurrently', async () => {
    await db.knowledgeSource.updateMany({ where: { title: { startsWith: TAG } }, data: { status: 'PENDING' } });
    const [a, b] = await Promise.all([repo.claim(3, new Date(0)), repo.claim(3, new Date(0))]);
    const mine = [...a, ...b].filter((s) => s.title.startsWith(TAG)).map((s) => s.id);
    expect(new Set(mine).size).toBe(mine.length);
    expect(mine.length).toBe(5);
  });

  test('re-scoping a source updates its chunks; a model change re-queues', async () => {
    await repo.updateSource(ids.courseB!, { visibility: 'PUBLIC', courseId: null });
    expect(await titles(await repo.textSearch('loops', { all: false, staff: false, courseIds: [] }, 50))).toEqual(['courseB']);
    await db.knowledgeSource.updateMany({ where: { title: { startsWith: TAG } }, data: { status: 'READY' } });
    expect(await repo.requeueForModel('another-model')).toBeGreaterThanOrEqual(5);
  });
});
