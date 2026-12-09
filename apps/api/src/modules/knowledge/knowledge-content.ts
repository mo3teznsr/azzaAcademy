import type { Role } from '@azza/shared';
import type { FileStorage } from '../../core/ports';
import type { Db } from '../../infrastructure/db';
import { canAccessRecorded } from '../subscriptions/access-policy';
import { allAccessSubscription, newestLiveSubscription } from '../subscriptions/recorded-subscription';
import type { AppSourceRef, KnowledgeFilter } from './knowledge.repository';

/** What an app source holds right now: Markdown to index, or a stored file to convert first. */
export type LoadedContent = { kind: 'text'; title: string; markdown: string } | { kind: 'file'; title: string; url: string; fileName: string } | null;

/** Reads app content for indexing and answers "which courses can this user open?" for search filtering. */
export interface KnowledgeContentSource {
  /** Every lesson, course page, published post and stored material that should be searchable. */
  appSources(now: Date): Promise<AppSourceRef[]>;
  load(kind: AppSourceRef['kind'], refId: string, now: Date): Promise<LoadedContent>;
  filterFor(user: { id: string; role: Role } | null, now: Date): Promise<KnowledgeFilter>;
}

const PUBLIC_FILTER: KnowledgeFilter = { all: false, staff: false, courseIds: [] };

/** A course page as Markdown: what a visitor sees on the public course page, both languages. */
export function coursePageMarkdown(c: {
  titleEn: string;
  titleAr: string | null;
  descriptionEn: string;
  descriptionAr: string | null;
  outcomesEn: string[];
  outcomesAr: string[];
  requirementsEn: string[];
  requirementsAr: string[];
  audienceEn: string[];
  audienceAr: string[];
  faq: unknown;
  level: string;
  type: string;
}): string {
  const list = (title: string, items: string[]) => (items.length ? `## ${title}\n\n${items.map((i) => `- ${i}`).join('\n')}` : '');
  const faq = Array.isArray(c.faq)
    ? (c.faq as Array<Record<string, unknown>>)
        .map((f) => {
          const q = [f.qEn, f.qAr].filter((x) => typeof x === 'string' && x).join(' / ');
          const a = [f.aEn, f.aAr].filter((x) => typeof x === 'string' && x).join('\n\n');
          return q && a ? `### ${q}\n\n${a}` : '';
        })
        .filter(Boolean)
        .join('\n\n')
    : '';
  return [
    `# ${c.titleEn}${c.titleAr ? ` — ${c.titleAr}` : ''}`,
    `Level: ${c.level}. Format: ${c.type === 'RECORDED' ? 'recorded lessons' : 'live classes'}.`,
    c.descriptionEn,
    c.descriptionAr ?? '',
    list('What you will learn', c.outcomesEn),
    list('ماذا ستتعلّم', c.outcomesAr),
    list('Requirements', c.requirementsEn),
    list('المتطلبات', c.requirementsAr),
    list('Who it is for', c.audienceEn),
    list('لمن هذه الدورة', c.audienceAr),
    faq ? `## FAQ\n\n${faq}` : '',
  ]
    .filter((s) => s.trim())
    .join('\n\n');
}

export class PrismaKnowledgeContent implements KnowledgeContentSource {
  constructor(
    private readonly db: Db,
    private readonly storage: Pick<FileStorage, 'keyFromUrl'>,
  ) {}

  async appSources(now: Date): Promise<AppSourceRef[]> {
    const [lessons, courses, posts, materials] = await Promise.all([
      this.db.lesson.findMany({ select: { id: true, titleEn: true, updatedAt: true, module: { select: { courseId: true } } } }),
      this.db.course.findMany({ where: { status: 'PUBLISHED' }, select: { id: true, titleEn: true, updatedAt: true } }),
      this.db.blogPost.findMany({ where: { status: 'PUBLISHED', publishedAt: { lte: now } }, select: { id: true, titleAr: true, titleEn: true, updatedAt: true } }),
      this.db.material.findMany({ where: { kind: { in: ['SLIDES', 'FILE'] } }, select: { id: true, title: true, url: true, createdAt: true, batch: { select: { courseId: true } } } }),
    ]);
    return [
      ...lessons.map((l) => ({ kind: 'LESSON' as const, refId: l.id, title: l.titleEn, courseId: l.module.courseId, visibility: 'COURSE' as const, updatedAt: l.updatedAt })),
      ...courses.map((c) => ({ kind: 'COURSE' as const, refId: c.id, title: c.titleEn, courseId: c.id, visibility: 'PUBLIC' as const, updatedAt: c.updatedAt })),
      ...posts.map((p) => ({ kind: 'BLOG' as const, refId: p.id, title: p.titleEn || p.titleAr, courseId: null, visibility: 'PUBLIC' as const, updatedAt: p.updatedAt })),
      // Only files in our own storage: external links are never fetched.
      ...materials
        .filter((m) => this.storage.keyFromUrl(m.url))
        .map((m) => ({ kind: 'MATERIAL' as const, refId: m.id, title: m.title, courseId: m.batch.courseId, visibility: 'COURSE' as const, updatedAt: m.createdAt })),
    ];
  }

  async load(kind: AppSourceRef['kind'], refId: string, now: Date): Promise<LoadedContent> {
    switch (kind) {
      case 'LESSON': {
        const l = await this.db.lesson.findUnique({ where: { id: refId }, select: { titleEn: true, titleAr: true, bodyEn: true, bodyAr: true, module: { select: { titleEn: true, course: { select: { titleEn: true } } } } } });
        if (!l) return null;
        const md = [`# ${l.titleEn}${l.titleAr ? ` — ${l.titleAr}` : ''}`, `Course: ${l.module.course.titleEn} › ${l.module.titleEn}`, l.bodyEn, l.bodyAr ?? ''].filter((s) => s.trim()).join('\n\n');
        return { kind: 'text', title: l.titleEn, markdown: md };
      }
      case 'COURSE': {
        const c = await this.db.course.findFirst({ where: { id: refId, status: 'PUBLISHED' } });
        return c ? { kind: 'text', title: c.titleEn, markdown: coursePageMarkdown(c) } : null;
      }
      case 'BLOG': {
        const p = await this.db.blogPost.findFirst({ where: { id: refId, status: 'PUBLISHED', publishedAt: { lte: now } } });
        if (!p) return null;
        const md = [`# ${p.titleAr}`, p.excerptAr, p.bodyAr, p.titleEn ? `# ${p.titleEn}` : '', p.excerptEn ?? '', p.bodyEn ?? ''].filter((s) => s.trim()).join('\n\n');
        return { kind: 'text', title: p.titleEn || p.titleAr, markdown: md };
      }
      case 'MATERIAL': {
        const m = await this.db.material.findUnique({ where: { id: refId }, select: { title: true, url: true } });
        if (!m || !this.storage.keyFromUrl(m.url)) return null;
        const fileName = decodeURIComponent(m.url.split('/').pop() ?? 'file');
        return { kind: 'file', title: m.title, url: m.url, fileName };
      }
    }
  }

  async filterFor(user: { id: string; role: Role } | null, now: Date): Promise<KnowledgeFilter> {
    if (!user) return PUBLIC_FILTER;
    if (user.role === 'ADMIN') return { all: true, staff: true, courseIds: [] };
    const [authored, taught, enrolled, plans, allAccess] = await Promise.all([
      this.db.course.findMany({ where: { createdById: user.id }, select: { id: true } }),
      this.db.batch.findMany({ where: { teacherId: user.id }, select: { courseId: true } }),
      this.db.enrollment.findMany({ where: { userId: user.id, status: 'ACTIVE' }, select: { batch: { select: { courseId: true } } } }),
      this.db.subscription.findMany({ where: { userId: user.id, courseId: { not: null }, status: { in: ['ACTIVE', 'CANCELLING', 'PAST_DUE'] } }, select: { courseId: true } }),
      allAccessSubscription(this.db, user.id),
    ]);
    const ids = new Set([...authored.map((c) => c.id), ...taught.map((b) => b.courseId), ...enrolled.map((e) => e.batch.courseId)]);
    // Plans: the same rule the lesson pages use (grace periods, transfer renewals waiting for review).
    for (const courseId of new Set(plans.flatMap((p) => (p.courseId ? [p.courseId] : [])))) {
      if (ids.has(courseId)) continue;
      if (canAccessRecorded(await newestLiveSubscription(this.db, courseId, user.id), now)) ids.add(courseId);
    }
    if (canAccessRecorded(allAccess, now)) {
      for (const c of await this.db.course.findMany({ where: { type: 'RECORDED', status: 'PUBLISHED' }, select: { id: true } })) ids.add(c.id);
    }
    return { all: false, staff: user.role === 'TEACHER', courseIds: [...ids] };
  }
}

/** Admin search tester: the user to search as. */
export async function findUserByEmail(db: Db, email: string): Promise<{ id: string; role: Role; email: string } | null> {
  const u = await db.user.findUnique({ where: { email: email.toLowerCase() }, select: { id: true, role: true, email: true } });
  return u ? { id: u.id, role: u.role as Role, email: u.email } : null;
}
