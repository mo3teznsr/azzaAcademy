import type { Role } from '@azza/shared';
import { z } from 'zod';
import type { LlmTool } from '../../core/ports';

export interface ToolContext {
  user: { id: string; role: Role; name: string; email: string; locale: string; timezone: string };
  now: Date;
}

/**
 * A capability the assistant can use, run as the signed-in user through the app's own services (so every permission
 * check still applies). `confirm` tools (money, deletion) only prepare an action the user must confirm.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a registry holds tools of many input types; each validates its own input
export interface AssistantTool<I = any> {
  name: string;
  description: string;
  roles: readonly Role[];
  input: z.ZodType<I>;
  /** read: looks things up. write: changes something (always audited). */
  kind: 'read' | 'write';
  /** Needs the user's explicit Confirm before it runs (moves money or deletes data). */
  confirm?: boolean;
  /** One line shown on the Confirm card / in the audit log, e.g. "Cancel your Excel plan at period end". */
  summarize?: (input: I, ctx: ToolContext) => string | Promise<string>;
  run: (input: I, ctx: ToolContext) => Promise<unknown>;
}

/** Defines a tool with its input type inferred from the zod schema. */
export function tool<S extends z.ZodType>(t: Omit<AssistantTool<z.infer<S>>, 'input'> & { input: S }): AssistantTool<z.infer<S>> {
  return t as AssistantTool<z.infer<S>>;
}

export function toLlmTool(t: AssistantTool): LlmTool {
  const schema = z.toJSONSchema(t.input, { target: 'draft-7' }) as Record<string, unknown>;
  delete schema.$schema;
  return { name: t.name, description: t.description + (t.confirm ? ' (The user must confirm before this runs.)' : ''), parameters: schema };
}
