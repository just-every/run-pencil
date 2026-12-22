import { nextOpening } from '../../shared/civilTime'
import type { NotificationMode } from './repository'

/** A publisher with no setting on this form yet starts on `mode`. A setting they already have stays, whatever it is. */
export async function startingChoice(db: D1Database, input: { flowId: string; operatorId: string | null; expectedVersion: number; mode: NotificationMode; now: string }): Promise<D1PreparedStatement[]> {
  const { flowId, operatorId, expectedVersion, mode, now } = input
  const publisher = 'FROM flows f JOIN operators o ON o.workspace_id=f.workspace_id WHERE f.id=? AND f.draft_version=? AND o.id=?'
  const statements: D1PreparedStatement[] = []
  if (mode === 'daily') {
    const window = await db.prepare('SELECT w.time_zone AS zone,w.sending_window_start AS start FROM workspaces w JOIN flows f ON f.workspace_id=w.id WHERE f.id=?').bind(flowId).first<{ zone: string; start: string }>()
    const next = nextOpening(now, window!.zone, window!.start)
    statements.push(db.prepare(`INSERT OR IGNORE INTO digest_preferences(flow_id,operator_id,epoch,enabled,cutoff,next_opening,next_day,zone,window_start) SELECT f.id,o.id,?,1,?,?,?,?,? ${publisher}
      AND NOT EXISTS(SELECT 1 FROM notification_preferences p WHERE p.flow_id=f.id AND p.operator_id=o.id)`)
      .bind(crypto.randomUUID(), now, next.at, next.day, window!.zone, window!.start, flowId, expectedVersion, operatorId))
  }
  statements.push(db.prepare(`INSERT OR IGNORE INTO notification_preferences(flow_id,operator_id,mode,updated_at) SELECT f.id,o.id,?,? ${publisher}`)
    .bind(mode === 'daily' ? 'off' : mode, now, flowId, expectedVersion, operatorId))
  return statements
}
