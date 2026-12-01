import { z } from 'zod'
import { resourceId } from '../../shared/validation'

const text = (max: number) => z.string().trim().min(1).max(max)
  .refine(value => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value))
const operator = z.object({ kind: z.literal('operator'), operatorId: resourceId }).strict()
const external = z.object({
  kind: z.literal('external'),
  name: text(100),
  allowedFields: z.array(resourceId).max(25).refine(ids => new Set(ids).size === ids.length),
}).strict()
const condition = z.object({
  fieldId: resourceId,
  comparison: z.enum(['equals', 'greater_than', 'at_least', 'less_than', 'at_most']),
  value: z.union([z.number().finite(), text(500), z.boolean()]),
}).strict()
const step = z.object({
  stage: z.number().int().min(1).max(8),
  reviewer: z.discriminatedUnion('kind', [operator, external]),
  condition: condition.optional(),
}).strict()
export const approvalPlanInput = z.object({
  version: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1),
  steps: z.array(step).max(16),
  notifyRespondent: z.boolean().default(false),
}).strict()

export const approvalDecisions = ['approved', 'rejected', 'changes_requested'] as const
export const approvalDecisionInput = z.object({ decision: z.enum(approvalDecisions), comment: text(2000) }).strict()
export const approvalToken = z.string().regex(/^[a-f0-9]{32}\.[a-f0-9]{64}$/)
export const approvalStepParams = z.object({ responseId: resourceId, stepId: z.string().regex(/^[a-f0-9]{32}$/) })

export type ApprovalPlanInput = z.input<typeof approvalPlanInput>
export type ApprovalStepInput = z.infer<typeof step>
export type ApprovalDecisionInput = z.infer<typeof approvalDecisionInput>
export type ApprovalDecision = ApprovalDecisionInput['decision']
export type ApprovalField = { id: string; prompt: string; questionType: string }
export type ApprovalPlan = z.output<typeof approvalPlanInput> & { fields: ApprovalField[] }
export type ApprovalStep = {
  id: string
  stage: number
  reviewer: string
  decision: ApprovalDecision | null
  comment: string | null
  decidedAt: string | null
  state: 'ready' | 'waiting' | 'unassigned' | 'closed' | 'decided'
  canDecide: boolean
  canShare: boolean
}
export type PriorApproval = { id: string; version: number; reviewer: string; decision: ApprovalDecision; comment: string; decidedAt: string }
export type SubmissionApprovals = {
  status: 'not_routed' | 'pending' | ApprovalDecision
  steps: ApprovalStep[]
  priorDecisions: PriorApproval[]
}
export type ExternalApproval = { reviewer: string; fields: Array<{ id: string; label: string; answer: string | null }> }

export const numericApprovalFields = ['number', 'rating', 'nps', 'currency'] as const
export const textApprovalFields = ['short_text', 'long_text', 'email', 'date'] as const
export function approvalConditionType(questionType: string) {
  if (numericApprovalFields.some(type => type === questionType)) return 'number'
  if (textApprovalFields.some(type => type === questionType)) return 'string'
  if (questionType === 'yes_no') return 'boolean'
  return undefined
}
