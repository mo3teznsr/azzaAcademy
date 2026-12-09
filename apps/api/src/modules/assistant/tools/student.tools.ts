import { SUPPORT_CATEGORIES, submissionInput } from '@azza/shared';
import { z } from 'zod';
import type { CertificateService } from '../../certificates/certificate.service';
import type { ContentService } from '../../content/content.service';
import type { CourseService } from '../../courses/course.service';
import type { MeService } from '../../me/me.service';
import type { CheckoutService } from '../../payments/checkout.service';
import type { ProgressService } from '../../progress/progress.service';
import type { QuizService } from '../../quizzes/quiz.service';
import type { SupportService } from '../../support/support.service';
import { tool } from '../assistant-tool';
import { slim } from './slim';

export interface StudentToolDeps {
  me: Pick<MeService, 'schedule' | 'enrollments'>;
  progress: Pick<ProgressService, 'summary'>;
  content: Pick<ContentService, 'assignments' | 'submit'>;
  quizzes: Pick<QuizService, 'mine'>;
  courses: Pick<CourseService, 'list'>;
  checkout: Pick<CheckoutService, 'joinWaitlist' | 'leaveWaitlist'>;
  support: Pick<SupportService, 'open'>;
  certificates: Pick<CertificateService, 'mine'>;
}

const DAY = 86_400_000;

/** Tools for learners (teachers and admins get the read-only ones that make sense for them too). */
export function studentTools(d: StudentToolDeps) {
  return [
    tool({
      name: 'my_schedule',
      description: 'The user’s upcoming live classes (title, batch, start time, join state) for the next N days.',
      roles: ['STUDENT', 'TEACHER', 'ADMIN'],
      kind: 'read',
      input: z.object({ days: z.number().int().min(1).max(60).default(14) }),
      run: async ({ days }, ctx) => slim(await d.me.schedule(ctx.user, { from: ctx.now.toISOString(), to: new Date(ctx.now.getTime() + days * DAY).toISOString() })),
    }),
    tool({
      name: 'my_courses',
      description: 'The user’s enrollments and batches (status, course, schedule summary).',
      roles: ['STUDENT'],
      kind: 'read',
      input: z.object({}),
      run: async (_i, ctx) => slim(await d.me.enrollments(ctx.user.id)),
    }),
    tool({
      name: 'my_progress',
      description: 'The learner’s study streak, this week’s activity, weekly goal and latest badges.',
      roles: ['STUDENT'],
      kind: 'read',
      input: z.object({}),
      run: async (_i, ctx) => slim(await d.progress.summary(ctx.user.id, ctx.user.timezone)),
    }),
    tool({
      name: 'my_assignments',
      description: 'Assignments in the learner’s active classes with due dates and whether they submitted. Set dueOnly to skip ones already past due.',
      roles: ['STUDENT'],
      kind: 'read',
      input: z.object({ dueOnly: z.boolean().default(true) }),
      run: async ({ dueOnly }, ctx) => {
        const enrollments = (await d.me.enrollments(ctx.user.id)) as Array<{ status: string; batch: { id: string; title?: string; course?: { titleEn?: string } } }>;
        const out: unknown[] = [];
        for (const e of enrollments.filter((x) => x.status === 'ACTIVE')) {
          const r = (await d.content.assignments(e.batch.id, ctx.user)) as { items: Array<{ id: string; title: string; dueAt: Date | string; maxScore: number; mySubmission?: unknown }> };
          for (const a of r.items) {
            if (dueOnly && new Date(a.dueAt) < ctx.now) continue;
            out.push({ id: a.id, title: a.title, course: e.batch.course?.titleEn, batchId: e.batch.id, dueAt: a.dueAt, maxScore: a.maxScore, submitted: !!a.mySubmission });
          }
        }
        return slim(out, 40);
      },
    }),
    tool({
      name: 'submit_assignment',
      description: 'Submit (or replace) the learner’s answer to an assignment, as text and/or a link. Only for their own classes.',
      roles: ['STUDENT'],
      kind: 'write',
      input: z.object({ assignmentId: z.string().min(1), text: submissionInput.shape.text, url: submissionInput.shape.url }).refine((v) => v.text || v.url, 'Give text or a link'),
      run: async ({ assignmentId, text, url }, ctx) => slim(await d.content.submit(assignmentId, { text, url }, ctx.user)),
    }),
    tool({
      name: 'my_quizzes',
      description: 'Quizzes in the learner’s classes with due dates, attempts left and best score.',
      roles: ['STUDENT'],
      kind: 'read',
      input: z.object({}),
      run: async (_i, ctx) => slim(await d.quizzes.mine(ctx.user)),
    }),
    tool({
      name: 'browse_courses',
      description: 'Published Azza courses, optionally filtered by level, type (LIVE classes or RECORDED self-paced) or teaching language.',
      roles: ['STUDENT', 'TEACHER', 'ADMIN'],
      kind: 'read',
      input: z.object({
        level: z.enum(['BEGINNER', 'INTERMEDIATE', 'ADVANCED']).optional(),
        type: z.enum(['LIVE', 'RECORDED']).optional(),
        language: z.enum(['AR', 'EN']).optional(),
      }),
      run: async (f, ctx) => {
        const r = (await d.courses.list({ ...f, skip: 0, take: 30 } as Parameters<CourseService['list']>[0], ctx.user)) as { items: Array<Record<string, unknown>>; total: number };
        return { total: r.total, courses: r.items.map((c) => ({ id: c.id, slug: c.slug, title: c.titleEn, titleAr: c.titleAr, level: c.level, type: c.type, priceFils: c.priceFils, monthlyPriceFils: c.monthlyPriceFils, rating: c.ratingAvg })) };
      },
    }),
    tool({
      name: 'join_waitlist',
      description: 'Put the user on the waitlist of a full batch.',
      roles: ['STUDENT'],
      kind: 'write',
      input: z.object({ batchId: z.string().min(1) }),
      run: async ({ batchId }, ctx) => slim(await d.checkout.joinWaitlist(ctx.user.id, batchId)),
    }),
    tool({
      name: 'leave_waitlist',
      description: 'Take the user off a batch waitlist (they lose their place).',
      roles: ['STUDENT'],
      kind: 'write',
      confirm: true,
      input: z.object({ batchId: z.string().min(1), courseTitle: z.string().max(200).optional().describe('For the confirmation card') }),
      summarize: (i, ctx) => (ctx.user.locale === 'ar' ? `مغادرة قائمة انتظار ${i.courseTitle ?? 'هذه الدفعة'} (ستفقد مكانك)` : `Leave the waitlist for ${i.courseTitle ?? 'this batch'} (you lose your place)`),
      run: async ({ batchId }, ctx) => slim(await d.checkout.leaveWaitlist(ctx.user.id, batchId)),
    }),
    tool({
      name: 'open_support_ticket',
      description: 'Open a support ticket for the user so the Azza team follows up.',
      roles: ['STUDENT', 'TEACHER'],
      kind: 'write',
      input: z.object({ subject: z.string().trim().min(1).max(140), category: z.enum(SUPPORT_CATEGORIES), body: z.string().trim().min(1).max(4000) }),
      run: async (i, ctx) => {
        const t = (await d.support.open(i, ctx.user)) as { id: string; status: string };
        return { ticketId: t.id, status: t.status };
      },
    }),
    tool({
      name: 'my_certificates',
      description: 'The learner’s certificates and the courses they are working towards one in.',
      roles: ['STUDENT'],
      kind: 'read',
      input: z.object({}),
      run: async (_i, ctx) => slim(await d.certificates.mine(ctx.user.id)),
    }),
  ];
}
