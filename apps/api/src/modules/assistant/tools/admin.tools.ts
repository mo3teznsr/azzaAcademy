import { SUPPORT_STATUSES } from '@azza/shared';
import { z } from 'zod';
import { ForbiddenError } from '../../../core/errors';
import type { AdminService } from '../../admin/admin.service';
import type { ReportService } from '../../reports/report.service';
import type { SupportService } from '../../support/support.service';
import { tool, type ToolContext } from '../assistant-tool';
import { slim } from './slim';

export interface AdminToolDeps {
  reports: Pick<ReportService, 'report'>;
  admin: Pick<AdminService, 'listUsers'>;
  support: Pick<SupportService, 'list' | 'reply'>;
  /** Bank transfers and plan payments waiting for review (the admin transfers screen's two queries). */
  pendingTransfers: () => Promise<unknown>;
}

/** These services trust their callers (only their routes check the role), so every tool checks ADMIN itself. */
const adminOnly = (ctx: ToolContext) => {
  if (ctx.user.role !== 'ADMIN') throw new ForbiddenError();
};
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');

export function adminTools(d: AdminToolDeps) {
  return [
    tool({
      name: 'platform_report',
      description: 'Revenue, enrollments, refunds, attendance and per-course figures for a date range (Asia/Dubai days, YYYY-MM-DD). Amounts are in fils (100 fils = 1 AED).',
      roles: ['ADMIN'],
      kind: 'read',
      input: z.object({ from: isoDay.optional(), to: isoDay.optional() }),
      run: async (q, ctx) => {
        adminOnly(ctx);
        const r = (await d.reports.report(q)) as Record<string, unknown>;
        return slim({ range: r.range, kpis: r.kpis, previous: r.previous, revenueByCourse: r.revenueByCourse, recorded: r.recorded }, 15);
      },
    }),
    tool({
      name: 'find_users',
      description: 'Find people by name or email (optionally by role): id, name, email, role, joined date.',
      roles: ['ADMIN'],
      kind: 'read',
      input: z.object({ q: z.string().trim().min(2).max(100), role: z.enum(['STUDENT', 'TEACHER', 'ADMIN']).optional() }),
      run: async ({ q, role }, ctx) => {
        adminOnly(ctx);
        return slim(await d.admin.listUsers({ q, role, skip: 0, take: 20 }));
      },
    }),
    tool({
      name: 'support_tickets',
      description: 'Support tickets, newest first, optionally by status (OPEN, AWAITING_USER, RESOLVED).',
      roles: ['ADMIN'],
      kind: 'read',
      input: z.object({ status: z.enum(SUPPORT_STATUSES).optional() }),
      run: async ({ status }, ctx) => {
        adminOnly(ctx);
        return slim(await d.support.list({ status, page: 1, pageSize: 20 } as Parameters<SupportService['list']>[0], ctx.user));
      },
    }),
    tool({
      name: 'reply_to_ticket',
      description: 'Reply to a support ticket as Azza support (the user is notified and the ticket waits for them).',
      roles: ['ADMIN'],
      kind: 'write',
      input: z.object({ ticketId: z.string().min(1), body: z.string().trim().min(1).max(4000) }),
      run: async ({ ticketId, body }, ctx) => {
        adminOnly(ctx);
        const t = (await d.support.reply(ticketId, body, ctx.user)) as { id: string; status: string };
        return { ticketId: t.id, status: t.status };
      },
    }),
    tool({
      name: 'pending_transfers',
      description: 'Bank transfers and plan payments waiting for an admin to check the receipt.',
      roles: ['ADMIN'],
      kind: 'read',
      input: z.object({}),
      run: async (_i, ctx) => {
        adminOnly(ctx);
        return slim(await d.pendingTransfers(), 30);
      },
    }),
  ];
}
