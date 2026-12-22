import { ToolRefusal } from './refusal'
import type { JsonSchema, JsonSchemaObject, ToolContext, ToolDefinition } from '../base/agent-door/index.ts'
import { followUpRuleSchema, type FollowUpRule } from '../core/features/submissions/follow-up-model'
import { saveFollowUpRule } from '../core/features/submissions/follow-ups'
import { followUpAssignment, followUpQueue, requireSubmissionFlow, type QueueQuery } from '../core/features/submissions/read'
import type { FollowUpStart } from '../core/features/submissions/write'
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
const states = { enum: ['open', 'closed', 'all'] }
const assignments = { anyOf: [{ enum: ['mine', 'assigned', 'unassigned', 'all'] }, id] }
const instant = { ...date, pattern: '^[^.]+(\\.[0-9]{1,3}([zZ]|[+-][0-9]{2}:[0-9]{2}))?$' }
const count = { type: 'integer', minimum: 0 }
const rate = nullable({ type: 'number', minimum: 0, maximum: 1 })
const totals = object({
  total: count, unassigned: count, unresolved: count, closedOnTime: count, closedLate: count, closedOnTimeRate: rate,
  confirmedOnTime: count, confirmedLate: count, confirmedOnTimeRate: rate, closedWithoutConfirmedContact: count,
  acceptedWithoutConfirmation: count,
  closedEvidence: object({ confirmed: count, acceptedOnly: count, unknown: count, none: count }),
  transport: object({ none: count, queued: count, handoff: count, cancelled: count, accepted: count, rejected: count, unknown: count }),
})
const summary = object({ fromInclusive: date, toExclusive: date, asOf: date, revisionId: nullable(id),
  assignmentBasis: { const: 'current' }, assignment: assignments, state: states, all: totals, due: totals })
const assignment = { responseId: id, version, assigneeId: nullable(id) }
const start = object({ responseVersion: date, deadlineHours: { type: 'integer', minimum: 1, maximum: 8760 } })
const rule = nullable(object({
  metric: { enum: ['nps', 'csat', 'ces'] }, threshold: { type: 'integer', minimum: 0, maximum: 10 },
  deadlineHours: { type: 'integer', minimum: 1, maximum: 8760 }, assigneeId: id,
}))
const item = object({ ...assignment, revisionId: id, dueAt: date, closedAt: nullable(date),
  delivery: nullable({ type: 'string' }), emailInvitation: { type: 'boolean' },
  nextAction: { enum: ['done', 'assign_follow_up', 'follow_up', 'check_support_ticket', 'with-assignee'] },
  supportTicket: nullable(object({ id: { type: 'string' }, url: nullable({ type: 'string' }) })) })
const actor = (ctx: ToolContext) => ({ ...ctx.actor, approvers: ctx.approvers })
const resources = (args: Args) => [{ uri: `pencil://flows/${args.flowId}`, name: `Pencil form ${args.flowId}` }]

function queueQuery(args: Args, ctx: ToolContext): QueueQuery {
  const query = args as QueueQuery
  if (!query.dueWindow) return query
  // Confirmed contact totals belong to Results. Queue access alone only exposes workflow metadata.
  if (!ctx.scopes.includes('pencil.flows.read')) throw new ToolRefusal('insufficient_scope', 'The deadline report also requires pencil.flows.read.')
  const from = Date.parse(query.dueWindow.from), to = Date.parse(query.dueWindow.to)
  if (!(from < to) || from < Date.parse('0000-01-01T00:00:00Z') || to > Date.parse('9999-12-31T23:59:59.999Z')) {
    throw new ToolRefusal('invalid_arguments', 'Choose a valid deadline window with the start before the end.')
  }
  return { ...query, dueWindow: { from: new Date(from).toISOString(), to: new Date(to).toISOString() } }
}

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
  const current = (args: Args, ctx: ToolContext) => native(async () => {
    if (args.start && (!ctx.scopes.includes('pencil.responses.read') || !ctx.scopes.includes('pencil.submissions.read'))) {
      throw new ToolRefusal('insufficient_scope', 'Starting work requires response and submission read access.')
    }
    return followUpAssignment(ctx.db, (await operator(ctx)).workspaceId, String(args.flowId), String(args.revisionId),
      String(args.responseId), Boolean(args.start))
  })
  return [
    { ...base, name: 'pencil.flows.follow_up_queue', title: 'Find feedback follow-ups and measure outcomes by deadline', readOnly: true, scope: 'pencil.submissions.read',
      description: 'Page by deadline across published revisions. Pass next as after until null. Defaults to open. With pencil.flows.read too, supply dueWindow {from,to} (inclusive start, exclusive end, ISO timestamps) to include open and closed and get full filtered totals on every page. summary.all covers the window, summary.due only deadlines reached by asOf. Rates use each total. closedEvidence counts each closure once. Only recorded contact confirms outreach. Acceptance alone is unconfirmed and unknown attempts must never be resent. Filter by revisionId or current assignment (all, assigned, mine, unassigned or operator ID). Use sponsorId for your sponsor. Follow nextAction. supportTicket shows a request already with a help desk: check that ticket and never open another. Leave with-assignee to its operator unless authorized to reassign. Assignment grants no contact permission. For help requests without an item use response_context. Check follow_up for work assigned to your sponsor.',
      inputSchema: object({ flowId: id, state: states, assignment: assignments, revisionId: id,
        dueWindow: object({ from: instant, to: instant }), after: position,
        limit: { type: 'integer', minimum: 1, maximum: submissionLimits.pageSize } }, ['flowId']),
      outputSchema: object({ sponsorId: id, operatorIds: { type: 'array', items: id }, followUpRule: rule,
        items: { type: 'array', items: item }, next: nullable(position), summary },
        ['sponsorId', 'operatorIds', 'followUpRule', 'items', 'next']),
      classify: (args, ctx) => {
        queueQuery(args, ctx) // Refuse missing report authority before a policy can hold the read.
        return standard()
      },
      run: (args, ctx) => native(async () => {
        const query = queueQuery(args, ctx)
        const person = await operator(ctx)
        return { result: await followUpQueue(ctx.db, person.workspaceId, String(args.flowId), person.id, query) }
      }) },
    { ...base, name: 'pencil.flows.assign_follow_up', title: 'Start or assign a feedback follow-up', readOnly: false, scope: 'pencil.submissions.write',
      description: 'For open work use IDs and version from follow_up_queue. To start work once on a released request with workflow.dueAt null, use response_context (pencil.responses.read and pencil.submissions.read), workflow.version (0 if new), assigneeId and start {responseVersion, deadlineHours}. Deadline runs from assignment. Set assigneeId to a workspace operator ID or null to unassign. A changed assignment invalidates prior email proposals. This never requests mail.',
      inputSchema: object({ flowId: id, revisionId: id, ...assignment, version: count, start },
        ['flowId', 'revisionId', 'responseId', 'version', 'assigneeId']), outputSchema: object(assignment),
      target: async (args, ctx) => {
        await current(args, ctx)
        return { kind: 'response', id: String(args.responseId) }
      },
      revision: async (args, ctx) => (await current(args, ctx)).version,
      classify: async (args, ctx, completed) => {
        const item = await current(args, ctx)
        const opening = args.start as FollowUpStart | undefined
        if (!completed && opening && (!args.assigneeId || item.dueAt || item.responseVersion !== opening.responseVersion)) {
          throw new ToolRefusal('conflict', 'Refresh the request and assign an unopened item to a current operator.')
        }
        if (!completed && (item.closedAt || item.version !== args.version)) {
          throw new ToolRefusal('conflict', 'Refresh the open follow-up before assigning it.')
        }
        return standard()
      },
      summary: async args => ({ target: { id: String(args.responseId), name: 'Feedback follow-up' },
        items: [`Revision ${args.revisionId}, workflow version ${args.version}`, args.assigneeId ? `Assign to ${args.assigneeId}` : 'Unassign',
          ...(args.start ? [`Start follow-up on response version ${(args.start as FollowUpStart).responseVersion}, due in ${(args.start as FollowUpStart).deadlineHours} hours`] : [])] }),
      run: (args, ctx) => native(async () => {
        const person = await operator(ctx)
        const result = await new SubmissionService(ctx.db).assignFollowUp(person.workspaceId, String(args.flowId), person.id,
          String(args.revisionId), String(args.responseId), Number(args.version), args.assigneeId as string | null, actor(ctx), args.start as FollowUpStart | undefined)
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
