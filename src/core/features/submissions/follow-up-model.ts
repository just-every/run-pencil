import { z } from 'zod'
import { resourceId } from '../../shared/validation'

export const scoreRanges = { nps: [0, 10], csat: [1, 5], ces: [1, 7] } as const
export const followUpRuleSchema = z.object({
  metric: z.enum(['nps', 'csat', 'ces']),
  threshold: z.number().int(),
  assigneeId: resourceId,
  deadlineHours: z.number().int().min(1).max(8760),
}).strict().refine(rule => {
  const [min, max] = scoreRanges[rule.metric]
  return rule.threshold >= min && rule.threshold <= max
})
export const followUpOutcomeSchema = z.object({
  contacted: z.boolean(),
  outcome: z.string().trim().min(1).max(2000),
  version: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
}).strict()
export type FollowUpRule = z.infer<typeof followUpRuleSchema>
export type FollowUpOutcome = z.infer<typeof followUpOutcomeSchema>
export type FollowUpDetail = {
  metric: FollowUpRule['metric']
  score: number
  dueAt: string
  permission: 'anonymous' | 'opted-out' | 'not-granted' | 'no-address' | 'permitted'
  contactEmail: string | null
  contactedAt: string | null
  closedAt: string | null
  outcome: string | null
  isAssignee: boolean
}
