import { ulid } from 'ulid'
import { ConflictError } from '../../shared/errors'
import { holdSentence, type HoldReason } from './hold-words'

const day = 86_400_000
const literal = (value = '') => `'${value.replaceAll("'", "''")}'`

/**
 * Whoever stops or pauses the agents stops Pencil's own AI too. This is the one place that decides it: `sql()` is a
 * condition without parameters that a write carries in its own statement, and `reasons()` reads the same condition.
 * A policy that expired or never came holds nothing, and neither does one signed for another installation.
 *
 * The audit remembers when a hold began and ended (`ai.held`, `ai.resumed`), and that an owner went on after a Stop that
 * disconnected the Business (`ai.continued`). So no table is needed, and an older version reads these rows as plain activity.
 */
export class AiHold {
  private known?: Promise<Record<HoldReason, string>>
  constructor(private readonly db: D1Database, private readonly own: { issuer?: string; installationId?: string }) {}

  private conditions() {
    return this.known ??= (async () => {
      const { results } = await this.db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name IN ('agent_door_state', 'bs_settings')").all<{ name: string }>()
      const door = results.some(row => row.name === 'agent_door_state'), business = results.some(row => row.name === 'bs_settings')
      const stopped = 'EXISTS (SELECT 1 FROM bs_settings WHERE singleton = 1 AND stopped = 1)'
      return {
        here: door ? 'EXISTS (SELECT 1 FROM agent_door_state WHERE id = 1 AND local_paused <> 0)' : '0',
        // After a Stop that disconnected the Business no Resume can come, so its last pause no longer counts.
        business: door ? `(EXISTS (SELECT 1 FROM agent_door_state WHERE id = 1 AND json_extract(envelope, '$.paused') = 1
          AND json_extract(envelope, '$.iss') = ${literal(this.own.issuer)} AND json_extract(envelope, '$.sub') = ${literal(this.own.installationId)})${business ? ` AND NOT ${stopped}` : ''})` : '0',
        // The owner's word to go on names this one Stop. A later Stop holds again.
        disconnected: business ? `EXISTS (SELECT 1 FROM bs_settings b WHERE b.singleton = 1 AND b.stopped = 1 AND NOT EXISTS (SELECT 1 FROM audit_entries a
          WHERE a.subject_type = 'ai' AND a.kind = 'ai.continued' AND json_extract(a.details_json, '$.stop') = b.rev || ':' || b.token))` : '0',
      }
    })()
  }

  /** True while Pencil's own AI must stand still. */
  async sql() { return `(${Object.values(await this.conditions()).join(' OR ')})` }

  async reasons(): Promise<HoldReason[]> {
    const conditions = Object.entries(await this.conditions()) as Array<[HoldReason, string]>
    const row = await this.db.prepare(`SELECT ${conditions.map(([reason, sql]) => `${sql} AS ${reason}`).join(', ')}`).first<Record<HoldReason, number>>()
    return conditions.map(([reason]) => reason).filter(reason => row![reason])
  }

  /** A person who asks for AI help while it is on hold reads why it does not come. */
  async refuse() {
    const reasons = await this.reasons()
    if (reasons.length) throw new ConflictError(holdSentence(reasons))
  }

  /** The owner uses AI on without the Business that was disconnected. Local Pause still holds. */
  async goOn(workspaceId: string, operatorId: string) {
    const { disconnected } = await this.conditions()
    if (disconnected !== '0') await this.db.prepare(`INSERT INTO audit_entries (id, workspace_id, kind, actor_operator_id, subject_type, subject_id, details_json, created_at)
      SELECT ?, ?, 'ai.continued', ?, 'ai', ?, json_object('stop', rev || ':' || token), ? FROM bs_settings WHERE ${disconnected}`)
      .bind(ulid(), workspaceId, operatorId, workspaceId, new Date().toISOString()).run()
  }

  /** The timer writes down when a hold began and when it ended. */
  async note(now: Date) {
    const kind = `CASE WHEN ${await this.sql()} THEN 'ai.held' ELSE 'ai.resumed' END`
    await this.db.prepare(`INSERT INTO audit_entries (id, workspace_id, kind, actor_operator_id, subject_type, subject_id, details_json, created_at)
      SELECT lower(hex(randomblob(16))), w.id, ${kind}, NULL, 'ai', w.id, '{}', ? FROM workspaces w
      WHERE ${kind} <> COALESCE((SELECT a.kind FROM audit_entries a WHERE a.subject_type = 'ai' AND a.subject_id = w.id AND a.kind IN ('ai.held', 'ai.resumed')
        ORDER BY a.created_at DESC, a.rowid DESC LIMIT 1), 'ai.resumed')`).bind(now.toISOString()).run()
  }

  /** Where the last day began on a clock that stands still during a hold. */
  async dayAgo(now: Date) {
    const { results } = await this.db.prepare(`SELECT DISTINCT kind, created_at AS at FROM audit_entries WHERE subject_type = 'ai' AND kind IN ('ai.held', 'ai.resumed') ORDER BY created_at DESC LIMIT 400`).all<{ kind: string; at: string }>()
    const holds: Array<{ from: number; to: number }> = []
    let from: number | undefined
    for (const row of results.reverse()) {
      if (row.kind === 'ai.held') from ??= Date.parse(row.at)
      else if (from !== undefined) { holds.push({ from, to: Date.parse(row.at) }); from = undefined }
    }
    if (from !== undefined) holds.push({ from, to: Math.max(from, now.getTime()) })
    let since = now.getTime() - day
    for (const hold of holds.reverse()) {
      if (hold.to <= since) break
      since -= hold.to - hold.from
    }
    return new Date(since)
  }
}
