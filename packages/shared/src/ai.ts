import { z } from 'zod';

/** AI providers an admin can add a key for. All but ANTHROPIC speak the OpenAI Chat Completions API. */
export const AI_PROVIDERS = ['VERCEL', 'OPENROUTER', 'OPENCODE', 'OPENAI', 'ANTHROPIC', 'GOOGLE', 'CUSTOM'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

/** What a call is for; each task has one assigned model (plus an optional fallback). */
export const AI_TASKS = ['CHAT', 'ASSISTANT', 'CRM_REPLY', 'EMBEDDING', 'OCR', 'GRADING', 'TRANSCRIPTION'] as const;
export type AiTask = (typeof AI_TASKS)[number];

/** Default base URLs; CUSTOM has none (the admin enters it). */
export const AI_PROVIDER_BASE_URLS: Record<AiProvider, string | null> = {
  VERCEL: 'https://ai-gateway.vercel.sh/v1',
  OPENROUTER: 'https://openrouter.ai/api/v1',
  OPENCODE: 'https://opencode.ai/inference/openai/v1',
  OPENAI: 'https://api.openai.com/v1',
  ANTHROPIC: 'https://api.anthropic.com/v1',
  GOOGLE: 'https://generativelanguage.googleapis.com/v1beta/openai',
  CUSTOM: null,
};

/** Providers without an embeddings API; they can't serve the EMBEDDING task. */
export const AI_PROVIDERS_WITHOUT_EMBEDDINGS: readonly AiProvider[] = ['ANTHROPIC'];
/** Providers without a speech-to-text API; they can't serve the TRANSCRIPTION task. */
export const AI_PROVIDERS_WITHOUT_TRANSCRIPTION: readonly AiProvider[] = ['ANTHROPIC'];

const httpsUrl = z
  .url()
  .max(300)
  .refine((v) => /^https:\/\//.test(v) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(v + '/'), 'Use an https URL');
const label = z.string().trim().min(1).max(60);
const model = z.string().trim().min(1).max(200);
const apiKey = z.string().trim().min(8).max(500);

export const aiCredentialInput = z
  .object({ provider: z.enum(AI_PROVIDERS), label, apiKey, baseUrl: httpsUrl.nullish() })
  .refine((v) => v.provider !== 'CUSTOM' || !!v.baseUrl, { path: ['baseUrl'], message: 'A base URL is required for a custom provider' });
export type AiCredentialInput = z.infer<typeof aiCredentialInput>;

/** Omitted fields stay; `apiKey` replaces the stored key. */
export const aiCredentialPatch = z.object({ label: label.optional(), apiKey: apiKey.optional(), baseUrl: httpsUrl.nullish(), enabled: z.boolean().optional() });
export type AiCredentialPatch = z.infer<typeof aiCredentialPatch>;

const pricePerM = z.number().int().min(0).max(100_000_000);
export const aiAssignmentInput = z
  .object({
    credentialId: z.string().min(1),
    model,
    fallbackCredentialId: z.string().min(1).nullish(),
    fallbackModel: model.nullish(),
    inputPriceFilsPerM: pricePerM.default(0),
    outputPriceFilsPerM: pricePerM.default(0),
  })
  .refine((v) => !v.fallbackCredentialId === !v.fallbackModel, { path: ['fallbackModel'], message: 'Pick both a fallback key and model, or neither' });
export type AiAssignmentInput = z.input<typeof aiAssignmentInput>;

/** null = no limit. */
export const aiLimitsInput = z.object({
  monthlyBudgetFils: z.number().int().min(0).max(1_000_000_000).nullable(),
  userDailyRequests: z.number().int().min(1).max(100_000).nullable(),
});
export type AiLimitsInput = z.infer<typeof aiLimitsInput>;

export const aiPlaygroundInput = z.object({ task: z.enum(AI_TASKS), prompt: z.string().trim().min(1).max(4000) });
export type AiPlaygroundInput = z.infer<typeof aiPlaygroundInput>;

export interface AiCredentialView {
  id: string;
  provider: AiProvider;
  label: string;
  baseUrl: string | null;
  /** The provider's base URL in use (the override, else the default). */
  effectiveBaseUrl: string | null;
  keyLast4: string;
  enabled: boolean;
  lastTestedAt: string | null;
  lastTestOk: boolean | null;
  lastTestError: string | null;
  createdAt: string;
}

export interface AiAssignmentView {
  task: AiTask;
  credentialId: string;
  model: string;
  fallbackCredentialId: string | null;
  fallbackModel: string | null;
  inputPriceFilsPerM: number;
  outputPriceFilsPerM: number;
}

export interface AiUsageSummary {
  /** Calendar month (UTC) to date. */
  monthCostFils: number;
  monthRequests: number;
  monthFailed: number;
  monthInputTokens: number;
  monthOutputTokens: number;
  byTask: { task: AiTask; requests: number; costFils: number }[];
}

/** GET /admin/ai */
export interface AiAdminView {
  /** False when keys can't be saved (production without AI_KEYS_ENCRYPTION_KEY). */
  encryptionReady: boolean;
  credentials: AiCredentialView[];
  assignments: AiAssignmentView[];
  limits: AiLimitsInput;
  usage: AiUsageSummary;
}

export interface AiModelOption {
  id: string;
  name: string | null;
}

export interface AiTestResult {
  ok: boolean;
  error: string | null;
  models: number | null;
}

export interface AiPlaygroundResult {
  text: string | null;
  /** For EMBEDDING: the vector length. */
  dimensions: number | null;
  model: string;
  provider: AiProvider;
  usedFallback: boolean;
  inputTokens: number;
  outputTokens: number;
  costFils: number;
  durationMs: number;
}
