import type { CrmAgentMode, CrmChannelName } from '@azza/shared';
import type { Db } from '../../../infrastructure/db';

export interface AgentSettings {
  modes: Partial<Record<CrmChannelName, CrmAgentMode>>;
  instructions: string;
  allowedCoupons: string[];
  handoffKeywords: string[];
  maxRepliesPerHour: number;
}

export const DEFAULT_AGENT_SETTINGS: AgentSettings = { modes: {}, instructions: '', allowedCoupons: [], handoffKeywords: [], maxRepliesPerHour: 8 };

export interface AgentSettingsRepository {
  get(): Promise<AgentSettings>;
  save(patch: Partial<AgentSettings>): Promise<AgentSettings>;
}

const asSettings = (r: { modes: unknown; instructions: string; allowedCoupons: string[]; handoffKeywords: string[]; maxRepliesPerHour: number }): AgentSettings => ({
  modes: r.modes && typeof r.modes === 'object' && !Array.isArray(r.modes) ? (r.modes as AgentSettings['modes']) : {},
  instructions: r.instructions,
  allowedCoupons: r.allowedCoupons,
  handoffKeywords: r.handoffKeywords,
  maxRepliesPerHour: r.maxRepliesPerHour,
});

export class PrismaAgentSettingsRepository implements AgentSettingsRepository {
  constructor(private readonly db: Db) {}
  async get() {
    const r = await this.db.crmAgentSettings.findUnique({ where: { id: 'default' } });
    return r ? asSettings(r) : DEFAULT_AGENT_SETTINGS;
  }
  async save(patch: Partial<AgentSettings>) {
    const data = { ...patch, ...(patch.modes && { modes: patch.modes as object }) };
    return asSettings(await this.db.crmAgentSettings.upsert({ where: { id: 'default' }, create: { id: 'default', ...data }, update: data }));
  }
}

/** A course the agent may talk about: only published courses, with batches people can still join. */
export interface CatalogCourse {
  slug: string;
  title: string;
  titleAr: string | null;
  type: 'LIVE' | 'RECORDED';
  level: string;
  /** VAT-inclusive, in AED. LIVE: per seat; RECORDED: monthly / yearly plan. */
  priceAed: number | null;
  monthlyAed: number | null;
  yearlyAed: number | null;
  batches: { code: string; startsOn: string; language: string; seatsLeft: number; timezone: string }[];
  url: string;
}

export interface CourseCatalog {
  courses(): Promise<CatalogCourse[]>;
}

export class PrismaCourseCatalog implements CourseCatalog {
  constructor(
    private readonly db: Db,
    private readonly inclusive: (fils: number) => number,
    private readonly webUrl: string,
    private readonly now: () => Date,
  ) {}

  async courses(): Promise<CatalogCourse[]> {
    const rows = await this.db.course.findMany({
      where: { status: 'PUBLISHED' },
      orderBy: [{ featuredRank: 'asc' }, { createdAt: 'desc' }],
      take: 40,
      select: {
        slug: true,
        titleEn: true,
        titleAr: true,
        type: true,
        level: true,
        priceFils: true,
        monthlyPriceFils: true,
        yearlyPriceFils: true,
        batches: {
          where: { status: { in: ['ENROLLING', 'FULL', 'RUNNING'] }, startsOn: { gte: new Date(this.now().getTime() - 14 * 86_400_000) } },
          orderBy: { startsOn: 'asc' },
          take: 4,
          select: { code: true, startsOn: true, language: true, capacity: true, timezone: true, _count: { select: { enrollments: { where: { status: { in: ['ACTIVE', 'PENDING_PAYMENT', 'AWAITING_TRANSFER'] } } } } } },
        },
      },
    });
    const aed = (f: number | null) => (f == null ? null : Math.round(this.inclusive(f)) / 100);
    return rows.map((c) => ({
      slug: c.slug,
      title: c.titleEn,
      titleAr: c.titleAr,
      type: c.type,
      level: c.level,
      priceAed: aed(c.priceFils),
      monthlyAed: aed(c.monthlyPriceFils),
      yearlyAed: aed(c.yearlyPriceFils),
      batches: c.batches.map((b) => ({ code: b.code, startsOn: b.startsOn.toISOString().slice(0, 10), language: b.language, seatsLeft: Math.max(0, b.capacity - b._count.enrollments), timezone: b.timezone })),
      url: `${this.webUrl.replace(/\/$/, '')}/courses/${c.slug}`,
    }));
  }
}
