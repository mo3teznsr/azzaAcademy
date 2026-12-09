import { gradeInput, quizInput } from '@azza/shared';
import { z } from 'zod';
import type { AnnouncementService } from '../../announcements/announcement.service';
import type { BatchService } from '../../batches/batch.service';
import type { ContentService } from '../../content/content.service';
import type { QuizService } from '../../quizzes/quiz.service';
import { tool } from '../assistant-tool';
import { slim } from './slim';

export interface TeacherToolDeps {
  batches: Pick<BatchService, 'list' | 'roster'>;
  announcements: Pick<AnnouncementService, 'postToBatch'>;
  content: Pick<ContentService, 'addAssignment' | 'submissions' | 'grade'>;
  quizzes: Pick<QuizService, 'create' | 'publish'>;
}

/** Tools for teachers (admins get them too: the services let admins act on any batch). */
export function teacherTools(d: TeacherToolDeps) {
  return [
    tool({
      name: 'my_batches',
      description: 'The batches this teacher teaches (all batches for an admin): id, course, status, dates, seats.',
      roles: ['TEACHER', 'ADMIN'],
      kind: 'read',
      input: z.object({ status: z.enum(['ENROLLING', 'FULL', 'RUNNING', 'COMPLETED']).optional() }),
      run: async ({ status }, ctx) => slim(await d.batches.list({ status, skip: 0, take: 50 } as Parameters<BatchService['list']>[0], ctx.user), 50),
    }),
    tool({
      name: 'batch_roster',
      description: 'Students in a batch with attendance, to spot who needs attention.',
      roles: ['TEACHER', 'ADMIN'],
      kind: 'read',
      input: z.object({ batchId: z.string().min(1) }),
      run: async ({ batchId }, ctx) => slim(await d.batches.roster(batchId, ctx.user), 60),
    }),
    tool({
      name: 'post_announcement',
      description: 'Post an announcement to a batch (students are notified). Write it in the class’s language.',
      roles: ['TEACHER', 'ADMIN'],
      kind: 'write',
      input: z.object({ batchId: z.string().min(1), title: z.string().trim().min(1).max(120), body: z.string().trim().min(1).max(4000), pinned: z.boolean().default(false) }),
      run: async ({ batchId, ...a }, ctx) => {
        const r = (await d.announcements.postToBatch(batchId, { ...a, notify: true }, ctx.user)) as { id: string };
        return { announcementId: r.id, posted: true };
      },
    }),
    tool({
      name: 'create_assignment',
      description: 'Create an assignment in a batch with a due date (ISO 8601) and max score.',
      roles: ['TEACHER', 'ADMIN'],
      kind: 'write',
      input: z.object({ batchId: z.string().min(1), title: z.string().min(2).max(200), description: z.string().max(5000).default(''), dueAt: z.iso.datetime(), maxScore: z.number().int().min(1).max(1000).default(100) }),
      run: async ({ batchId, ...a }, ctx) => slim(await d.content.addAssignment(batchId, a, ctx.user)),
    }),
    tool({
      name: 'create_quiz',
      description:
        'Create a quiz in a batch from questions you wrote (SINGLE, MULTIPLE or TRUE_FALSE; mark correct options). It stays a draft unless publish is true.',
      roles: ['TEACHER', 'ADMIN'],
      kind: 'write',
      input: z.object({ batchId: z.string().min(1), quiz: quizInput, publish: z.boolean().default(false) }),
      run: async ({ batchId, quiz, publish }, ctx) => {
        const q = (await d.quizzes.create(batchId, quiz, ctx.user)) as { id: string };
        if (publish) await d.quizzes.publish(batchId, q.id, ctx.user);
        return { quizId: q.id, published: publish, questions: quiz.questions.length };
      },
    }),
    tool({
      name: 'submissions_to_grade',
      description: 'Submissions to an assignment, with what each student sent and any grade.',
      roles: ['TEACHER', 'ADMIN'],
      kind: 'read',
      input: z.object({ assignmentId: z.string().min(1) }),
      run: async ({ assignmentId }, ctx) => slim(await d.content.submissions(assignmentId, ctx.user), 40),
    }),
    tool({
      name: 'grade_submission',
      description: 'Grade a submission with a whole-number score (up to the assignment’s max) and feedback. The student is notified.',
      roles: ['TEACHER', 'ADMIN'],
      kind: 'write',
      input: z.object({ submissionId: z.string().min(1), score: gradeInput.shape.score, feedback: gradeInput.shape.feedback }),
      run: async ({ submissionId, ...g }, ctx) => slim(await d.content.grade(submissionId, g, ctx.user)),
    }),
  ];
}
