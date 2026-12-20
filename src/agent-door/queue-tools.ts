import { ToolRefusal, type JsonSchema, type JsonSchemaObject, type ToolContext, type ToolDefinition } from '../base/agent-door/index.ts'
import { followUpRuleSchema, type FollowUpRule } from '../core/features/submissions/follow-up-model'
import { saveFollowUpRule } from '../core/features/submissions/follow-ups'
import { followUpAssignment, followUpQueue, requireSubmissionFlow, type QueueQuery } from '../core/features/submissions/read'
import { SubmissionService } from '../core/features/submissions/service'
import { submissionLimits } from '../core/features/submissions/model'

type Args = Record<string, unknown>
const object = (properties: Record<string, JsonSchema>, required = Object.keys(properties)): JsonSchemaObject =>
  ({ type: 'object', properties, required, additionalProperties: false })
const nullable = (value: JsonSchema) => ({ anyOf: [value, { type: 'null' }] })
const id = { type: 'string', pattern: '^[0-9A-HJKMNP-TV-Z]{26}$' }
const date = { type: 'string', format: 'date-time' }
const version = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER }
const position = object({ dueAt: date, responseId: id })
const assignment = { responseId: id, version, assigneeId: nullable(id) }
const rule = nullable(object({
  metric: { enum: ['nps', 'csat', 'ces'] }, threshold: { type: 'integer', minimum: 0, maximum: 10 },
  deadlineHours: { type: 'integer', minimum: 1, maximum: 8760 }, assigneeId: id,
}))
const item = object({ ...assignment, revisionId: id, dueAt: date, closedAt: nullable(date),
  delivery: nullable({ type: 'string' }), emailInvitation: { type: 'boolean' } })
const actor = (ctx: ToolContext) => ({ ...ctx.actor, approvers: ctx.approvers })
const resources = (args: Args) => [{ uri: `pencil://flows/${args.flowId}`, name: `Pencil form ${args.flowId}` }]

function parseRule(value: unknown) {
  const parsed = followUpRuleSchema.nullable().safeParse(value)
  if (!parsed.success) throw new ToolRefusal('invalid_arguments', 'Check the score range and deadline.')
  return parsed.data
}
function describe(rule: FollowUpRule | null) {
  return rule ? `${rule.metric} at or below ${rule.threshold}, assigned to ${rule.assigneeId} for ${rule.deadlineHours} hours` : 'off'
}

export function queueTools(operator: (ctx: ToolContext) => Promise<{ id: string; workspaceId: string }>,
  native: <T>(call: () => Promise<T>) => Promise<T>): ToolDefinition[] {
  const standard = () => [{ class: 'standard' as const, facts: { measure: 1 } }]
  const base: Pick<ToolDefinition, 'classes' | 'clauses' | 'classify' | 'target' | 'untrusted'> = {
    classes: ['standard'], clauses: ['WORK-001', 'PROG-004'], untrusted: true,
    classify: async (args, ctx, completed) => {
      // Completed replays skip target resolution. Recheck native visibility.
      if (completed) await native(async () => requireSubmissionFlow(ctx.db, (await operator(ctx)).workspaceId, String(args.flowId)))
      return standard()
    },
    target: (args, ctx) => native(async () => {
      await requireSubmissionFlow(ctx.db, (await operator(ctx)).workspaceId, String(args.flowId))
      return { kind: 'flow', id: String(args.flowId) }
    }),
  }
  const current = (args: Args, ctx: ToolContext) => native(async () =>
    followUpAssignment(ctx.db, (await operator(ctx)).workspaceId, String(args.flowId), String(args.revisionId), String(args.responseId)))
  return [
    { ...base, name: 'pencil.flows.follow_up_queue', title: 'Find score follow-ups and assignees', readOnly: true, scope: 'pencil.submissions.read',
      description: 'Open items across published revisions, earliest deadline first. Pass next as after until null. Use sponsorId for your sponsor or choose a workspace operatorId. Assignment grants no contact permission. For assigned email invitations check follow_up before proposing mail.',
      inputSchema: object({ flowId: id, state: { enum: ['open', 'closed'] }, assignment: { enum: ['mine', 'unassigned', 'all'] },
        after: position, limit: { type: 'integer', minimum: 1, maximum: submissionLimits.pageSize } }, ['flowId']),
      outputSchema: object({ sponsorId: id, operatorIds: { type: 'array', items: id }, followUpRule: rule, items: { type: 'array', items: item }, next: nullable(position) }),
      run: (args, ctx) => native(async () => {
        const person = await operator(ctx)
        return { result: await followUpQueue(ctx.db, person.workspaceId, String(args.flowId), person.id, args as QueueQuery) }
      }) },
    { ...base, name: 'pencil.flows.assign_follow_up', title: 'Assign an open score follow-up', readOnly: false, scope: 'pencil.submissions.write',
      description: 'Use the IDs and version from follow_up_queue. Set assigneeId to a workspace operator ID or null to unassign. A changed assignment invalidates prior email proposals. This never requests mail.',
      inputSchema: object({ flowId: id, revisionId: id, ...assignment }), outputSchema: object(assignment),
      target: async (args, ctx) => {
        await current(args, ctx)
        return { kind: 'response', id: String(args.responseId) }
      },
      revision: async (args, ctx) => (await current(args, ctx)).version,
      classify: async (args, ctx, completed) => {
        const item = await current(args, ctx)
        if (!completed && (item.closedAt || item.version !== args.version)) {
          throw new ToolRefusal('conflict', 'Refresh the open follow-up before assigning it.')
        }
        return standard()
      },
      summary: async args => ({ target: { id: String(args.responseId), name: 'Feedback follow-up' },
        items: [`Revision ${args.revisionId}, workflow version ${args.version}`, args.assigneeId ? `Assign to ${args.assigneeId}` : 'Unassign'] }),
      run: (args, ctx) => native(async () => {
        const person = await operator(ctx)
        const result = await new SubmissionService(ctx.db).assignFollowUp(person.workspaceId, String(args.flowId), person.id,
          String(args.revisionId), String(args.responseId), Number(args.version), args.assigneeId as string | null, actor(ctx))
        return { result, resources: resources(args) }
      }) },
    { ...base, name: 'pencil.flows.set_follow_up_rule', title: 'Set future score follow-up assignments', readOnly: false, scope: 'pencil.submissions.write',
      description: 'Copy followUpRule from follow_up_queue as expectedRule. Set rule for future low scores (NPS 0–10, CSAT 1–5, CES 1–7) or null to disable. Existing items and consent stay unchanged. No email is requested.',
      inputSchema: object({ flowId: id, expectedRule: rule, rule }), outputSchema: object({ followUpRule: rule }),
      summary: async args => ({ target: { id: String(args.flowId), name: 'Future score follow-ups' },
        items: ['From ' + describe(parseRule(args.expectedRule)), 'To ' + describe(parseRule(args.rule))] }),
      run: (args, ctx) => native(async () => {
        const person = await operator(ctx)
        const followUpRule = parseRule(args.rule)
        await saveFollowUpRule(ctx.db, person.workspaceId, String(args.flowId), person.id, followUpRule,
          { expected: parseRule(args.expectedRule), actor: actor(ctx) })
        return { result: { followUpRule }, resources: resources(args) }
      }) },
  ]
}
