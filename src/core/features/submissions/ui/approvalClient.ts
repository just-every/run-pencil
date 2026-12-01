import { ApiError } from '../../../app/api'
import type { ApprovalDecisionInput, ApprovalPlan, ApprovalPlanInput, ExternalApproval, SubmissionApprovals } from '../approvalModel'

async function request<T>(path: string, body?: unknown, credentials: RequestCredentials = 'same-origin'): Promise<T> {
  const response = await fetch(path, {
    credentials, cache: 'no-store', ...(credentials === 'omit' ? { referrerPolicy: 'no-referrer' as const } : {}),
    ...(body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  const result = await response.json() as T & { error?: string; message?: string }
  if (!response.ok) throw new ApiError(result.error ?? 'REQUEST_FAILED', result.message ?? 'The approval request could not be completed.', response.status)
  return result
}
const inbox = (flowId: string) => `/api/app/flows/${encodeURIComponent(flowId)}/submissions`
const responses = (flowId: string, responseId: string) => `${inbox(flowId)}/${encodeURIComponent(responseId)}/approvals`
const external = (responseId: string, stepId: string) => `/api/approval/${encodeURIComponent(responseId)}/${encodeURIComponent(stepId)}`

export const approvalApi = {
  plan: (flowId: string) => request<ApprovalPlan>(inbox(flowId) + '/approval-plan'),
  save: (flowId: string, input: ApprovalPlanInput) => request<ApprovalPlan>(inbox(flowId) + '/approval-plan', input),
  steps: (flowId: string, responseId: string) => request<SubmissionApprovals>(responses(flowId, responseId)),
  decide: (flowId: string, responseId: string, stepId: string, input: ApprovalDecisionInput) =>
    request<Pick<ApprovalDecisionInput, 'decision'>>(`${responses(flowId, responseId)}/${encodeURIComponent(stepId)}/decision`, input),
  reassign: (flowId: string, responseId: string, stepId: string, operatorId: string) =>
    request<SubmissionApprovals>(`${responses(flowId, responseId)}/${encodeURIComponent(stepId)}/reassign`, { operatorId }),
  link: (flowId: string, responseId: string, stepId: string) =>
    request<{ path: string; expiresAt: string }>(`${responses(flowId, responseId)}/${encodeURIComponent(stepId)}/link`, {}),
  external: (responseId: string, stepId: string, token: string) =>
    request<ExternalApproval>(external(responseId, stepId) + '/open', { token }, 'omit'),
  externalDecision: (responseId: string, stepId: string, token: string, input: ApprovalDecisionInput) =>
    request<Pick<ApprovalDecisionInput, 'decision'>>(external(responseId, stepId) + '/decision', { token, ...input }, 'omit'),
}
