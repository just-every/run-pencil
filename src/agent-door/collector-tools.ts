import { prepareBearerWrite } from '../base/agent-door/index.ts'
import type { JsonSchema, JsonSchemaObject, ToolContext } from '../base/agent-door/types.ts'
import type { PencilServices } from '../core/app/services'
import { collectorChannels, collectorInput, type Collector } from '../core/features/collectors'
import { trafficSource, type TrafficRow } from '../core/features/traffic'
import { trafficDay } from '../core/shared/trafficDay'
import { nativeId as id } from './ids'
import { ToolRefusal } from './refusal'

type Args = Record<string, unknown>
const object = (properties: Record<string, JsonSchema>, required = Object.keys(properties)): JsonSchemaObject =>
  ({ type: 'object', properties, required, additionalProperties: false })
const nullable = (value: JsonSchema) => ({ anyOf: [value, { type: 'null' }] })
const text = { type: 'string' }, day = { type: 'string', format: 'date' }, count = { type: 'integer', minimum: 0 }
const counts = { views: count, starts: count, submissions: count }
const selection = { flowId: id, revisionId: id }
const channel = { enum: collectorChannels }
const url = { type: 'string', format: 'uri' }
const state = { enum: ['open', 'closed', 'expired', 'full'], description: 'Collector state when recorded. A replay returns the original receipt. Check traffic for its current state. Form admission and access rules still apply.' }
const link = { source: text, collectorId: id, name: text, channel, state, publicUrl: url }

function proposal(args: Args) {
  const input = collectorInput.safeParse({ name: args.name, channel: args.channel ?? 'web' })
  if (!input.success) throw new ToolRefusal('invalid_arguments', 'Choose a collector name and channel.')
  return input.data
}

/** Check before asking for approval. The native insert also guards admission and the publication. */
function checkCollector(args: Args, flow: {
  status: string; currentPublishedRevisionId: string | null; currentLimits: { deadlineAt: string | null } | null
}) {
  proposal(args)
  if (args.revisionId !== flow.currentPublishedRevisionId) {
    throw new ToolRefusal('revision_conflict', 'Choose the current publication of this form.', { current_revision: flow.currentPublishedRevisionId })
  }
  const deadline = flow.currentLimits?.deadlineAt
  if (flow.status !== 'open' || deadline && Date.parse(deadline) <= Date.now()) {
    throw new ToolRefusal('FLOW_CLOSED', 'Choose an open published form for a new collector.')
  }
}

export const collectorWrite = {
  verb: 'create_collector', title: 'Create a named collection link', clauses: ['DIST-017', 'FLOW-008'],
  validateFlow: checkCollector,
  description: 'Create one named URL on the current open form. Pass currentPublishedRevisionId as revisionId and expected_revision. Use a fresh idempotency_key for each link and repeat it with identical arguments on retry. Channel is a label only. Sends nothing. Links follow later publications. Save source and revisionId for pencil.flows.traffic.',
  inputSchema: object({ ...selection, name: { type: 'string', minLength: 1, maxLength: 120, pattern: '\\S' },
    channel: { ...channel, default: 'web' } }, ['flowId', 'revisionId', 'name']),
  outputSchema: object({ ...selection, ...link }),
  details: async (args: Args) => {
    const { name, channel } = proposal(args)
    return [`New collection link “${name}” (${channel})`, 'The link follows future publications of this form. Nothing will be sent.']
  },
}

// Only the shareable URL leaves Pencil. Never spread the native collector's lifetime counts or key.
function publicLink(collector: Collector, origin: string) {
  return { source: trafficSource(collector), collectorId: collector.id, name: collector.name, channel: collector.channel,
    state: collector.state, publicUrl: collector.publicPath ? new URL(collector.publicPath, origin).href : null }
}

export async function createCollector(services: PencilServices, workspaceId: string, args: Args, ctx: ToolContext) {
  const flowId = String(args.flowId), revisionId = String(args.revisionId)
  const collector = await services.collectors.create({ workspaceId, flowId, operatorId: ctx.person.id, agent: {
    revisionId, actor: { agent: ctx.actor.agent, for: ctx.actor.for, approvers: ctx.approvers },
    prepare: (sql, ...values) => prepareBearerWrite(ctx, sql, ...values), approvalBatch: ctx.approvalBatch,
  } }, proposal(args))
  return { flowId, revisionId, ...publicLink(collector, ctx.origin) }
}

export const trafficRead = {
  verb: 'traffic', title: 'Recover collection links and compare traffic', readOnly: true, clauses: ['DIST-017', 'RSLT-013'],
  description: 'Views, starts and accepted submissions by source for one published revision. Optional from and to are inclusive workspace dates (YYYY-MM-DD). Up to 1,000 source/day rows. Match by source, never by name. Current links follow the latest publication. A submission belongs to its start day. Excludes tests, imports and unreleased submissions. No answers, identities, unique visitor counts, payment or buyer qualification. Check coverage before interpreting zero.',
  inputSchema: object({ ...selection, from: day, to: day }, ['flowId', 'revisionId']),
  outputSchema: object({ ...selection, from: nullable(day), to: nullable(day), timeZone: text,
    startedAt: nullable({ type: 'string', format: 'date-time', description: 'First recorded view or start on this installation.' }),
    coverage: { enum: ['not_started', 'before_tracking', 'partial', 'tracked', 'future'],
      description: 'Tracking window in the current workspace zone. The first day and today can be partial. Zero means no recorded activity, never proof the link was available.' },
    totals: object(counts),
    sources: { type: 'array', items: object({ ...link, collectorId: nullable(text), channel: nullable(channel),
      state: nullable(state), publicUrl: nullable(url), ...counts }) },
    rows: { type: 'array', items: object({ source: text, label: text, day, ...counts }) },
  }),
}

function coverage({ startedAt, timeZone, rows }: Awaited<ReturnType<PencilServices['traffic']['report']>>, from?: string, to?: string) {
  if (!startedAt) return rows.length ? 'partial' : 'not_started'
  const first = trafficDay(startedAt, timeZone), today = trafficDay(new Date().toISOString(), timeZone)
  // The workspace can change zone. Its current calendar cannot invalidate a frozen day with activity.
  if (!rows.length && to && to < first) return 'before_tracking'
  if (!rows.length && from && from > today) return 'future'
  return from && from > first && to && to < today ? 'tracked' : 'partial'
}

export async function readTraffic(services: PencilServices, workspaceId: string, args: Args, ctx: ToolContext) {
  const flowId = String(args.flowId), revisionId = String(args.revisionId)
  const from = args.from as string | undefined, to = args.to as string | undefined
  const report = await services.traffic.report(workspaceId, flowId, revisionId, from, to, { excludeImportHistory: true })
  const { rows, totals, startedAt, timeZone } = report
  const collectors = await services.collectors.list(workspaceId, flowId)
  // Start with all public links, including those with no activity. A deleted link can still have views.
  type Source = Pick<TrafficRow, 'source' | 'views' | 'starts' | 'submissions'> & {
    name: string; collectorId: string | null; channel: string | null; state: string | null; publicUrl: string | null
  }
  const sources = new Map<string, Source>()
  for (const collector of collectors) {
    if (!collector.publicPath) continue
    const link = publicLink(collector, ctx.origin)
    sources.set(link.source, { ...link, views: 0, starts: 0, submissions: 0 })
  }
  for (const row of rows) {
    const source = sources.get(row.source) ?? { source: row.source, name: row.label, collectorId: null, channel: null,
      state: null, publicUrl: null, views: 0, starts: 0, submissions: 0 }
    source.views += row.views
    source.starts += row.starts
    source.submissions += row.submissions
    sources.set(row.source, source)
  }
  return { flowId, revisionId, from: from ?? null, to: to ?? null, timeZone, startedAt,
    coverage: coverage(report, from, to), totals, sources: [...sources.values()], rows }
}
