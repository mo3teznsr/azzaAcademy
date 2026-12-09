/**
 * Knowledge-base evals: runs the golden questions in evals/knowledge.json against the configured database and AI models.
 * NOT part of `bun test` (it calls real providers and costs a little).
 *
 *   bun run eval:knowledge            index pending content first, then evaluate
 *   bun run eval:knowledge --no-index evaluate what is indexed now
 *
 * Exits 1 when the pass rate is under `minPassRate`, or when any `forbid` source comes back (a permission leak).
 */
import { readFileSync } from 'node:fs';
import { loadConfig } from '../src/core/config';
import { createContainer } from '../src/container';
import { findUserByEmail } from '../src/modules/knowledge/knowledge-content';

interface EvalCase {
  id: string;
  as: string;
  query: string;
  expect?: string[];
  forbid?: string[];
  answer?: { mustInclude?: string[]; mustNotInclude?: string[] };
}
const spec = JSON.parse(readFileSync(new URL('../evals/knowledge.json', import.meta.url), 'utf8')) as { minPassRate: number; topK: number; cases: EvalCase[] };

const container = createContainer(loadConfig());
const { knowledge, aiGateway } = container.services;
const db = container.adapters.db;

if (!process.argv.includes('--no-index')) {
  console.info('Syncing and indexing…');
  console.info(' sync:', await knowledge.sync());
  for (let round = 0; round < 200; round++) {
    const r = await knowledge.indexPending(10);
    if (!r.indexed && !r.unchanged && !r.failed) break;
  }
}
const overview = await knowledge.overview();
const answers = await aiGateway.isConfigured('ASSISTANT');
console.info(`Index: ${overview.chunks} chunks (${overview.embeddedChunks} embedded with ${overview.embeddingModel ?? 'no model: keyword search only'}), converter: ${overview.converter}, answers: ${answers ? 'on' : 'off (no ASSISTANT model)'}\n`);

let passed = 0;
let leaks = 0;
const rows: string[][] = [];
for (const c of spec.cases) {
  const user = c.as === 'public' ? null : c.as === 'admin' ? { id: 'eval-admin', role: 'ADMIN' as const } : await findUserByEmail(db, c.as);
  if (c.as !== 'public' && !user) throw new Error(`${c.id}: no user ${c.as}`);
  const r = await knowledge.search(c.query, user, spec.topK);
  const titles = r.hits.map((h) => h.title);
  const problems: string[] = [];
  for (const t of c.expect ?? []) if (!titles.includes(t)) problems.push(`missing "${t}"`);
  for (const t of c.forbid ?? []) {
    if (titles.includes(t)) {
      problems.push(`LEAK "${t}"`);
      leaks++;
    }
  }
  if (c.answer && answers) {
    const a = await knowledge.answer(c.query, user);
    for (const s of c.answer.mustInclude ?? []) if (!a.answer.toLowerCase().includes(s.toLowerCase())) problems.push(`answer lacks "${s}"`);
    for (const s of c.answer.mustNotInclude ?? []) if (a.answer.toLowerCase().includes(s.toLowerCase())) problems.push(`answer has "${s}"`);
  }
  if (!problems.length) passed++;
  rows.push([problems.length ? 'FAIL' : 'pass', c.id, c.as, r.usedVectors ? 'hybrid' : 'keyword', problems.join('; ') || titles.slice(0, 3).join(' | ')]);
}

const width = (i: number) => Math.max(...rows.map((r) => r[i]!.length));
for (const r of rows) console.info(r.map((v, i) => (i < 4 ? v.padEnd(width(i)) : v)).join('  '));
const rate = passed / spec.cases.length;
console.info(`\n${passed}/${spec.cases.length} passed (${Math.round(rate * 100)}%), ${leaks} leak(s). Required: ${Math.round(spec.minPassRate * 100)}% and no leaks.`);
await db.$disconnect();
process.exit(leaks > 0 || rate < spec.minPassRate ? 1 : 0);
