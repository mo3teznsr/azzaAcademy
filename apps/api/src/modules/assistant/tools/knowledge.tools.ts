import { z } from 'zod';
import type { KnowledgeService } from '../../knowledge/knowledge.service';
import { tool } from '../assistant-tool';

/** Search Azza's material (lessons, course pages, posts, policies), filtered to what the user can open. */
export function knowledgeTools(knowledge: Pick<KnowledgeService, 'search'>) {
  return [
    tool({
      name: 'search_knowledge',
      description: "Search Azza's material: lessons, course pages, blog posts, class files and policies. Only returns what this user can open. Use it for any question about course content or Azza's rules.",
      roles: ['STUDENT', 'TEACHER', 'ADMIN'],
      kind: 'read',
      input: z.object({ query: z.string().min(2).max(500).describe('What to look for, in the user’s words') }),
      run: async ({ query }, ctx) => {
        const r = await knowledge.search(query, { id: ctx.user.id, role: ctx.user.role }, 6);
        return {
          sources: r.hits.map((h, i) => ({ n: i + 1, title: h.title, kind: h.kind, refId: h.refId })),
          results: r.hits.map((h, i) => ({ n: i + 1, title: h.title, section: h.heading, text: h.text })),
        };
      },
    }),
  ];
}
