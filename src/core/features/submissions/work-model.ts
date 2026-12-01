import { z } from 'zod'
import { resourceId } from '../../shared/validation'
import type { SubmissionOperator } from './model'

export const maxDelayMinutes = 90 * 24 * 60
export const maxWorkflowReminders = 10
const delay = z.number().int().min(1).max(maxDelayMinutes)
export const scheduleWorkSchema = z.object({
  kind: z.enum(['approval', 'handoff']),
  assigneeId: resourceId,
  escalationId: resourceId,
  reminderMinutes: z.array(delay).min(1).max(maxWorkflowReminders),
  deadlineMinutes: delay,
}).strict().refine(input => input.assigneeId !== input.escalationId, 'Choose a different operator for escalation.')
  .refine(input => new Set([...input.reminderMinutes, input.deadlineMinutes]).size === input.reminderMinutes.length + 1,
    'Set a different time for each reminder and the escalation.')
export const finishWorkSchema = z.object({ action: z.enum(['finish', 'cancel']) }).strict()
export type ScheduleWork = z.infer<typeof scheduleWorkSchema>
export type FinishWork = z.infer<typeof finishWorkSchema>
export type WorkMail = {
  id: string
  kind: 'reminder' | 'escalation'
  dueAt: string
  status: 'pending' | 'sending' | 'sent' | 'failed' | 'unknown' | 'cancelled'
  attempts: number
  reason: string | null
}
export type SubmissionWork = {
  id: string
  kind: ScheduleWork['kind']
  state: 'pending' | 'approved' | 'completed' | 'cancelled'
  assignee: SubmissionOperator | null
  escalation: SubmissionOperator | null
  deadlineAt: string
  paused: boolean
  canFinish: boolean
  deliveries: WorkMail[]
}
