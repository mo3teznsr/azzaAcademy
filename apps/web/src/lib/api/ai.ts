import type { AiAdminView, AiAssignmentInput, AiAssignmentView, AiCredentialInput, AiCredentialPatch, AiCredentialView, AiLimitsInput, AiModelOption, AiPlaygroundInput, AiPlaygroundResult, AiTask, AiTestResult } from '@azza/shared';
import { http, items } from './client';

const base = '/api/v1/admin/ai';

/** Admin › AI: provider keys, the model per task, limits, usage and the playground. */
export const aiAdminApi = {
  view: () => http.get<AiAdminView>(base),
  createCredential: (input: AiCredentialInput) => http.post<AiCredentialView>(`${base}/credentials`, input),
  updateCredential: (id: string, patch: AiCredentialPatch) => http.patch<AiCredentialView>(`${base}/credentials/${id}`, patch),
  deleteCredential: (id: string) => http.del<void>(`${base}/credentials/${id}`),
  testCredential: (id: string) => http.post<AiTestResult>(`${base}/credentials/${id}/test`),
  models: (id: string) => items(http.get<{ items: AiModelOption[] }>(`${base}/credentials/${id}/models`)),
  assign: (task: AiTask, input: AiAssignmentInput) => http.put<AiAssignmentView>(`${base}/assignments/${task}`, input),
  unassign: (task: AiTask) => http.del<void>(`${base}/assignments/${task}`),
  saveLimits: (input: AiLimitsInput) => http.put<AiLimitsInput>(`${base}/limits`, input),
  playground: (input: AiPlaygroundInput) => http.post<AiPlaygroundResult>(`${base}/playground`, input),
};
